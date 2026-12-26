import { getLedgerFreshnessConfig } from "@/config/env";
import {
  createPostgresProviderCatalog,
  createPostgresProviderInventoryService,
  createPostgresRepositories,
  getPrismaClient,
  mapDatabaseError,
} from "@/db";
import { createTestnetHorizonClient } from "@/stellar";
import { CoreOrchestrationError } from "./errors";
import { createRecoveryOrchestrator, type RecoveryOrchestrator } from "./orchestration";
import { verifyPreSignConditions } from "./pre-sign-recheck";
import { createHorizonTestnetSubmitter } from "./reconciliation";
import { createEnvTestnetProviderSigner } from "./signer/provider-signer";

const globalForCore = globalThis as typeof globalThis & {
  __claimliftOrchestrator?: RecoveryOrchestrator;
};

/**
 * Returns the server-side orchestration singleton backed by durable PostgreSQL persistence,
 * live Testnet provider catalog, atomic inventory reservation, and pre-sign ledger recheck.
 * Fails closed when DATABASE_URL is missing or invalid — never falls back to in-memory storage.
 */
export function getRecoveryOrchestrator(): RecoveryOrchestrator {
  if (!globalForCore.__claimliftOrchestrator) {
    const prisma = getPrismaClient();
    const repos = createPostgresRepositories(prisma);
    const providerSigner = createEnvTestnetProviderSigner();
    const horizonClient = createTestnetHorizonClient();
    const inventoryService = createPostgresProviderInventoryService(prisma);
    const providerCatalog = createPostgresProviderCatalog({ prisma, providerSigner });
    const { maxLedgerAgeSeconds } = getLedgerFreshnessConfig();

    globalForCore.__claimliftOrchestrator = createRecoveryOrchestrator({
      quotes: repos.quoteRepo,
      attempts: repos.attemptRepo,
      receipts: repos.receiptRepo,
      idempotency: repos.idempotencyStore,
      leases: repos.leaseStore,
      providerCatalog,
      providerSigner,
      submitter: createHorizonTestnetSubmitter(),
      horizonClient,
      persistenceMode: "POSTGRESQL",
      acceptQuoteAndCreateAttemptTx: repos.acceptQuoteAndCreateAttemptTx,
      createQuoteWithReservationTx: async (quote) => {
        try {
          await prisma.$transaction(async (tx) => {
            const inventory = await tx.providerInventory.findFirst({
              where: {
                providerId: quote.providerId,
                network: "TESTNET",
                assetCode: "XLM",
                status: "ACTIVE",
              },
            });
            if (!inventory) {
              throw new CoreOrchestrationError(
                "PROVIDER_UNAVAILABLE",
                "Active provider XLM inventory not found.",
                { httpStatus: 503, retryable: true },
              );
            }

            await tx.quote.create({
              data: {
                id: quote.quoteId,
                sessionId: quote.sessionId,
                recipientPublicKey: quote.recipientPublicKey,
                balanceId: quote.balanceId,
                assetCode: quote.asset.code,
                assetIssuer: quote.asset.issuer,
                providerId: quote.providerId,
                providerPublicKey: quote.providerPublicKey,
                policyVersion: quote.policyVersion,
                network: quote.network,
                fundingMechanism: quote.breakdown.fundingMechanism,
                grossClaimAmountStroops: BigInt(quote.breakdown.grossClaimAmountStroops),
                xlmFundingStroops: BigInt(quote.breakdown.xlmFundingStroops),
                providerCompensationStroops: BigInt(quote.breakdown.providerCompensationStroops),
                platformFeeStroops: BigInt(quote.breakdown.platformFeeStroops),
                estimatedNetworkFeeStroops: BigInt(quote.breakdown.estimatedNetworkFeeStroops),
                trustlineReserveDeltaStroops: BigInt(quote.breakdown.trustlineReserveDeltaStroops),
                expectedNetAssetAmountStroops: BigInt(
                  quote.breakdown.expectedNetAssetAmountStroops,
                ),
                expectedRemainingSpendableXlmStroops: BigInt(
                  quote.breakdown.expectedRemainingSpendableXlmStroops,
                ),
                status: quote.status,
                createdAt: new Date(quote.createdAt),
                expiresAt: new Date(quote.expiresAt),
              },
            });

            await inventoryService.reserveForQuote(tx, {
              inventoryId: inventory.id,
              quoteId: quote.quoteId,
              amountStroops: BigInt(quote.breakdown.xlmFundingStroops),
              expiresAt: new Date(quote.expiresAt),
            });
          });
        } catch (error) {
          throw mapDatabaseError(
            error,
            "Failed to reserve provider inventory and persist recovery quote.",
          );
        }
      },
      onReservationReleased: (quoteId, reason) =>
        inventoryService.releaseReservationByQuoteId(quoteId, reason),
      onReservationConsumed: (quoteId) => inventoryService.consumeReservationByQuoteId(quoteId),
      onEnqueueReconciliation: (attemptId, expectedTxHash) =>
        repos.reconciliationJobRepo.enqueue(attemptId, expectedTxHash),
      preSignRecheck: async ({ attempt, quote }) => {
        const signerPubKey = await providerSigner.getPublicKey();
        await verifyPreSignConditions(
          {
            horizonClient,
            prisma,
            providerSignerPublicKey: signerPubKey,
            maxLedgerAgeSeconds,
          },
          { attempt, quote },
        );
      },
      onAuditEvent: (ev) => repos.auditLogRepo.record(ev),
    });
  }
  return globalForCore.__claimliftOrchestrator;
}

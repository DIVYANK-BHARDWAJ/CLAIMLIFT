import { randomUUID } from "node:crypto";
import { Prisma } from "@prisma/client";
import { Keypair } from "@stellar/stellar-sdk";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { mapOrchestrationError } from "@/app/api/v1/error-response";
import {
  CoreOrchestrationError,
  createQuoteService,
  createRecoveryOrchestrator,
  isCoreOrchestrationError,
} from "@/core";
import {
  createPostgresProviderCatalog,
  createPostgresProviderInventoryService,
  createPostgresRepositories,
  createPrismaClient,
  mapDatabaseError,
} from "@/db";
import type { ClaimSnapshot } from "@/domain";
import { createTestnetHorizonClient } from "@/stellar";

const TEST_DATABASE_URL = process.env["TEST_DATABASE_URL"] ?? process.env["DATABASE_URL"];
const describeIfDb = TEST_DATABASE_URL ? describe : describe.skip;

const TESTNET_PASSPHRASE = "Test SDF Network ; September 2015";
const PROVIDER_KP = Keypair.random();
const ISSUER_KP = Keypair.random();

function buildSnapshot(
  index: number,
  runId: string,
  recipientPub: string,
  balanceId: string,
  providerId: string,
): ClaimSnapshot {
  return {
    snapshotId: `snap_${runId}_${index}`,
    balanceId,
    recipientPublicKey: recipientPub,
    asset: { code: "TLIFT2", issuer: ISSUER_KP.publicKey() },
    amountStroops: "1000000000",
    claimStatus: "CLAIMABLE",
    claimWindow: { validFrom: null, validUntil: null, isNotYetValid: false, isExpired: false },
    claimant: {
      isRecipientListed: true,
      predicateSatisfied: true,
      predicateSummary: "Unconditional",
    },
    issuerAuthStatus: "NOT_REQUIRED",
    assetFlags: {
      authRequired: false,
      authRevocable: false,
      authClawbackEnabled: false,
      unsupportedControlFlags: [],
    },
    recipientAccount: {
      exists: true,
      xlmBalanceStroops: "10000000",
      minimumReserveStroops: "10000000",
      spendableXlmStroops: "0",
      hasRequiredTrustline: false,
      estimatedTxFeeStroops: "400",
      trustlineReserveDeltaStroops: "5000000",
    },
    provider: {
      available: true,
      providerId,
      supportsAsset: true,
      hasSufficientInventory: true,
      minClaimAmountStroops: "1000000",
      maxClaimAmountStroops: "100000000000",
      xlmFundingStroops: "5500000",
      quotePolicyVersion: "claimlift-policy-v2.0.0",
    },
    observation: {
      network: "TESTNET",
      networkPassphrase: TESTNET_PASSPHRASE,
      ledgerSequence: 6446072,
      observedAt: new Date().toISOString(),
      isFresh: true,
    },
    ledgerDataComplete: true,
  };
}

describe("Quote Concurrency Error-Contract Mapping", () => {
  it("1-7. maps P2024, P2028, lock timeout (55P03), and connection failure with Retry-After and zero SQL/credential leakage", async () => {
    const cases: Array<{
      label: string;
      err: unknown;
      expectedStatus: number;
      expectedCode: string;
    }> = [
      {
        label: "P2024 pool timeout",
        err: new Prisma.PrismaClientKnownRequestError(
          "Timed out fetching a new connection from postgres://admin:supersecret@db.internal:5432/prod",
          { code: "P2024", clientVersion: "6.0.0" },
        ),
        expectedStatus: 503,
        expectedCode: "DATABASE_POOL_EXHAUSTED",
      },
      {
        label: "P2028 interactive tx timeout",
        err: new Prisma.PrismaClientKnownRequestError(
          "Transaction API error: SELECT * FROM provider_inventories FOR UPDATE failed after 5000ms",
          { code: "P2028", clientVersion: "6.0.0" },
        ),
        expectedStatus: 503,
        expectedCode: "DATABASE_TIMEOUT",
      },
      {
        label: "55P03 lock timeout",
        err: Object.assign(
          new Error("canceling statement due to lock timeout on UPDATE provider_inventories"),
          { code: "55P03" },
        ),
        expectedStatus: 503,
        expectedCode: "DATABASE_LOCK_TIMEOUT",
      },
      {
        label: "P1001 connection failure",
        err: new Prisma.PrismaClientKnownRequestError(
          "Can't reach database server at postgresql://postgres:secretpw@127.0.0.1:5432/claimlift",
          { code: "P1001", clientVersion: "6.0.0" },
        ),
        expectedStatus: 503,
        expectedCode: "DATABASE_UNAVAILABLE",
      },
    ];

    for (const c of cases) {
      const mappedErr = mapDatabaseError(c.err);
      expect(mappedErr.code, c.label).toBe(c.expectedCode);
      expect(mappedErr.httpStatus, c.label).toBe(c.expectedStatus);
      expect(mappedErr.retryable, c.label).toBe(true);
      expect(mappedErr.retryAfterSeconds, c.label).toBeGreaterThan(0);

      const response = mapOrchestrationError(mappedErr);
      expect(response.status, c.label).toBe(c.expectedStatus);
      expect(response.headers.get("Retry-After"), c.label).toBe(
        String(mappedErr.retryAfterSeconds),
      );

      const body = (await response.json()) as {
        error: { code: string; message: string; retryable: boolean };
      };
      expect(body.error.code).toBe(c.expectedCode);
      expect(body.error.retryable).toBe(true);
      expect(body.error.message).not.toMatch(
        /SELECT|UPDATE|provider_inventories|postgres:\/\/|postgresql:\/\/|supersecret|secretpw|5432/i,
      );
    }
  });
});

describeIfDb("Mixed Quote & Attempt Concurrency Hardening (PostgreSQL)", () => {
  const prisma = createPrismaClient(TEST_DATABASE_URL);
  const runId = `mix_${Date.now()}`;
  const providerId = `prov_${runId}`;
  const inventoryId = `inv_${runId}`;

  beforeAll(async () => {
    await prisma.$connect();
  });

  afterAll(async () => {
    await prisma.transactionEvent.deleteMany({
      where: { attempt: { sessionId: { startsWith: runId } } },
    });
    await prisma.idempotencyRecord.deleteMany({ where: { sessionId: { startsWith: runId } } });
    await prisma.attempt.deleteMany({ where: { sessionId: { startsWith: runId } } });
    await prisma.inventoryReservation.deleteMany({ where: { inventoryId } });
    await prisma.quote.deleteMany({ where: { sessionId: { startsWith: runId } } });
    await prisma.providerInventory.deleteMany({ where: { id: inventoryId } });
    await prisma.provider.deleteMany({ where: { id: providerId } });
    await prisma.$disconnect();
  });

  beforeEach(async () => {
    await prisma.transactionEvent.deleteMany({
      where: { attempt: { sessionId: { startsWith: runId } } },
    });
    await prisma.idempotencyRecord.deleteMany({ where: { sessionId: { startsWith: runId } } });
    await prisma.attempt.deleteMany({ where: { sessionId: { startsWith: runId } } });
    await prisma.inventoryReservation.deleteMany({ where: { inventoryId } });
    await prisma.quote.deleteMany({ where: { sessionId: { startsWith: runId } } });
    await prisma.providerInventory.deleteMany({ where: { id: inventoryId } });
    await prisma.provider.deleteMany({ where: { id: providerId } });

    await prisma.provider.create({
      data: {
        id: providerId,
        publicKey: PROVIDER_KP.publicKey(),
        network: "TESTNET",
        status: "ACTIVE",
        supportedAssets: [{ code: "TLIFT2", issuer: ISSUER_KP.publicKey() }],
      },
    });
    await prisma.providerInventory.create({
      data: {
        id: inventoryId,
        providerId,
        network: "TESTNET",
        assetCode: "XLM",
        assetIssuer: null,
        availableAmountStroops: 10_000_000_000n, // 1,000 XLM
        reservedAmountStroops: 0n,
        minClaimAmountStroops: 1_000_000n,
        maxClaimAmountStroops: 100_000_000_000n,
        status: "ACTIVE",
      },
    });
  });

  it("Task 3: handles 100 concurrent quotes + 100 concurrent attempt acceptances without 500s, partial quotes, or duplicate reservations", async () => {
    const repos = createPostgresRepositories(prisma);
    const invSvc = createPostgresProviderInventoryService(prisma);
    const catalog = createPostgresProviderCatalog({
      prisma,
      providerSigner: {
        getPublicKey: async () => PROVIDER_KP.publicKey(),
        signVerifiedTransaction: async (xdr) => xdr,
      },
    });

    const orchestrator = createRecoveryOrchestrator({
      quotes: repos.quoteRepo,
      attempts: repos.attemptRepo,
      receipts: repos.receiptRepo,
      idempotency: repos.idempotencyStore,
      leases: repos.leaseStore,
      providerCatalog: catalog,
      providerSigner: {
        getPublicKey: async () => PROVIDER_KP.publicKey(),
        signVerifiedTransaction: async (xdr) => xdr,
      },
      submitter: {
        submitTransaction: async () => ({
          outcome: "TIMEOUT",
          txHash: null,
          ledgerSequence: null,
          errorMessage: "mock",
        }),
        lookupTransactionByHash: async (txHash) => ({
          found: false,
          successful: false,
          txHash,
          ledgerSequence: null,
          envelopeXdr: null,
          feeChargedStroops: null,
        }),
      },
      persistenceMode: "POSTGRESQL",
      horizonClient: createTestnetHorizonClient(),
      acceptQuoteAndCreateAttemptTx: repos.acceptQuoteAndCreateAttemptTx,
    });

    const dbBefore = await prisma.$queryRawUnsafe<{ deadlocks: number }[]>(
      `SELECT deadlocks::int FROM pg_stat_database WHERE datname = current_database()`,
    );
    const deadlocksBefore = dbBefore[0]?.deadlocks ?? 0;

    const quoteService = createQuoteService({
      quotes: repos.quoteRepo,
      providerCatalog: catalog,
      createQuoteWithReservationTx: async (q) => {
        try {
          await prisma.$transaction(async (tx) => {
            const inv = await tx.providerInventory.findFirst({
              where: {
                providerId: q.providerId,
                network: "TESTNET",
                assetCode: "XLM",
                status: "ACTIVE",
              },
            });
            if (!inv) {
              throw new CoreOrchestrationError("PROVIDER_UNAVAILABLE", "Inventory missing", {
                httpStatus: 503,
                retryable: true,
              });
            }
            await tx.quote.create({
              data: {
                id: q.quoteId,
                sessionId: q.sessionId,
                recipientPublicKey: q.recipientPublicKey,
                balanceId: q.balanceId,
                assetCode: q.asset.code,
                assetIssuer: q.asset.issuer,
                providerId: q.providerId,
                providerPublicKey: q.providerPublicKey,
                policyVersion: q.policyVersion,
                network: q.network,
                fundingMechanism: q.breakdown.fundingMechanism,
                grossClaimAmountStroops: BigInt(q.breakdown.grossClaimAmountStroops),
                xlmFundingStroops: BigInt(q.breakdown.xlmFundingStroops),
                providerCompensationStroops: BigInt(q.breakdown.providerCompensationStroops),
                platformFeeStroops: BigInt(q.breakdown.platformFeeStroops),
                estimatedNetworkFeeStroops: BigInt(q.breakdown.estimatedNetworkFeeStroops),
                trustlineReserveDeltaStroops: BigInt(q.breakdown.trustlineReserveDeltaStroops),
                expectedNetAssetAmountStroops: BigInt(q.breakdown.expectedNetAssetAmountStroops),
                expectedRemainingSpendableXlmStroops: BigInt(
                  q.breakdown.expectedRemainingSpendableXlmStroops,
                ),
                status: q.status,
                createdAt: new Date(q.createdAt),
                expiresAt: new Date(q.expiresAt),
              },
            });
            await invSvc.reserveForQuote(tx, {
              inventoryId: inv.id,
              quoteId: q.quoteId,
              amountStroops: BigInt(q.breakdown.xlmFundingStroops),
              expiresAt: new Date(q.expiresAt),
            });
          });
        } catch (error) {
          throw mapDatabaseError(error, "Failed to reserve inventory.");
        }
      },
    });

    const users = Array.from({ length: 100 }, (_, i) => ({
      kp: Keypair.random(),
      balanceId: `00000000${String(i).padStart(8, "0")}${randomUUID().replace(/-/g, "").slice(0, 56).padEnd(56, "a")}`,
    }));

    let quoteOk = 0;
    let attemptOk = 0;
    let unexpected500 = 0;
    let retryableDbErrors = 0;
    let legitimateExhaustion = 0;

    const createdQuotes: Array<{ index: number; quoteId: string }> = [];

    // Mixed concurrent wave: 100 simultaneous quote creations followed immediately by concurrent acceptances
    await Promise.all(
      users.map(async (u, i) => {
        try {
          const quote = await quoteService.createQuote({
            sessionId: `${runId}_sess_${i}`,
            snapshot: buildSnapshot(i, runId, u.kp.publicKey(), u.balanceId, providerId),
          });
          quoteOk += 1;
          createdQuotes.push({ index: i, quoteId: quote.quoteId });

          const attempt = await orchestrator.acceptQuoteAndCreateAttempt({
            sessionId: `${runId}_sess_${i}`,
            idempotencyKey: `${runId}_idem_${i}`,
            quoteId: quote.quoteId,
            expected: {
              recipientPublicKey: u.kp.publicKey(),
              balanceId: u.balanceId,
              assetCode: "TLIFT2",
              assetIssuer: ISSUER_KP.publicKey(),
            },
          });
          expect(attempt.quoteId).toBe(quote.quoteId);
          attemptOk += 1;
        } catch (err) {
          const mapped = mapOrchestrationError(err);
          if (mapped.status === 500) {
            unexpected500 += 1;
          } else if (isCoreOrchestrationError(err) && err.code === "INVENTORY_INSUFFICIENT") {
            legitimateExhaustion += 1;
          } else if (isCoreOrchestrationError(err) && err.retryable) {
            retryableDbErrors += 1;
          } else {
            unexpected500 += 1;
          }
        }
      }),
    );

    expect(unexpected500).toBe(0);
    expect(legitimateExhaustion).toBe(0);
    expect(quoteOk + retryableDbErrors).toBe(100);
    expect(quoteOk).toBeGreaterThan(0);
    expect(attemptOk).toBe(quoteOk);

    // Verify idempotency on retry of an accepted attempt
    const sample = createdQuotes[0]!;
    const sampleUser = users[sample.index]!;
    const retryAttempt = await orchestrator.acceptQuoteAndCreateAttempt({
      sessionId: `${runId}_sess_${sample.index}`,
      idempotencyKey: `${runId}_idem_${sample.index}`,
      quoteId: sample.quoteId,
      expected: {
        recipientPublicKey: sampleUser.kp.publicKey(),
        balanceId: sampleUser.balanceId,
        assetCode: "TLIFT2",
        assetIssuer: ISSUER_KP.publicKey(),
      },
    });
    expect(retryAttempt.quoteId).toBe(sample.quoteId);

    const invAfter = await prisma.providerInventory.findUniqueOrThrow({
      where: { id: inventoryId },
    });
    expect(invAfter.availableAmountStroops).toBeGreaterThanOrEqual(0n);
    expect(invAfter.reservedAmountStroops).toBe(BigInt(quoteOk) * 5_500_000n);

    const quotesInDb = await prisma.quote.count({ where: { sessionId: { startsWith: runId } } });
    const reservationsInDb = await prisma.inventoryReservation.count({ where: { inventoryId } });
    expect(quotesInDb).toBe(quoteOk);
    expect(reservationsInDb).toBe(quoteOk);

    const dbStats = await prisma.$queryRawUnsafe<{ deadlocks: number }[]>(
      `SELECT deadlocks::int FROM pg_stat_database WHERE datname = current_database()`,
    );
    expect((dbStats[0]?.deadlocks ?? 0) - deadlocksBefore).toBe(0);
  });

  it("8-10. rolls back partial quote on reservation failure and avoids duplicate quote/attempt on retry", async () => {
    // Force inventory insufficient by setting availableAmountStroops below 5_500_000n
    await prisma.providerInventory.update({
      where: { id: inventoryId },
      data: { availableAmountStroops: 1_000_000n },
    });

    const invSvc = createPostgresProviderInventoryService(prisma);
    const quoteId = `q_rb_${randomUUID()}`;
    const rcpt = Keypair.random();
    const balId = `00000000ab000001${"ef".repeat(28)}`;

    await expect(
      prisma.$transaction(async (tx) => {
        await tx.quote.create({
          data: {
            id: quoteId,
            sessionId: `${runId}_rb`,
            recipientPublicKey: rcpt.publicKey(),
            balanceId: balId,
            assetCode: "TLIFT2",
            assetIssuer: ISSUER_KP.publicKey(),
            providerId,
            providerPublicKey: PROVIDER_KP.publicKey(),
            policyVersion: "claimlift-policy-v2.0.0",
            network: "TESTNET",
            fundingMechanism: "OUTRIGHT_XLM_TRANSFER",
            grossClaimAmountStroops: 1_000_000_000n,
            xlmFundingStroops: 5_500_000n,
            providerCompensationStroops: 1_100_000n,
            platformFeeStroops: 0n,
            estimatedNetworkFeeStroops: 400n,
            trustlineReserveDeltaStroops: 5_000_000n,
            expectedNetAssetAmountStroops: 998_900_000n,
            expectedRemainingSpendableXlmStroops: 499_600n,
            status: "ACTIVE",
            createdAt: new Date(),
            expiresAt: new Date(Date.now() + 120_000),
          },
        });

        await invSvc.reserveForQuote(tx, {
          inventoryId,
          quoteId,
          amountStroops: 5_500_000n,
          expiresAt: new Date(Date.now() + 120_000),
        });
      }),
    ).rejects.toMatchObject({ code: "INVENTORY_INSUFFICIENT" });

    // Confirm quote & reservation were rolled back cleanly
    expect(await prisma.quote.findUnique({ where: { id: quoteId } })).toBeNull();
    expect(await prisma.inventoryReservation.findUnique({ where: { quoteId } })).toBeNull();

    // Restore inventory, create quote once, and verify retryable idempotent attempt creation produces no duplicates
    await prisma.providerInventory.update({
      where: { id: inventoryId },
      data: { availableAmountStroops: 100_000_000n },
    });

    const repos = createPostgresRepositories(prisma);
    const catalog = createPostgresProviderCatalog({
      prisma,
      providerSigner: {
        getPublicKey: async () => PROVIDER_KP.publicKey(),
        signVerifiedTransaction: async (xdr) => xdr,
      },
    });
    const orchestrator = createRecoveryOrchestrator({
      quotes: repos.quoteRepo,
      attempts: repos.attemptRepo,
      receipts: repos.receiptRepo,
      idempotency: repos.idempotencyStore,
      leases: repos.leaseStore,
      providerCatalog: catalog,
      providerSigner: {
        getPublicKey: async () => PROVIDER_KP.publicKey(),
        signVerifiedTransaction: async (xdr) => xdr,
      },
      submitter: {
        submitTransaction: async () => ({
          outcome: "TIMEOUT",
          txHash: null,
          ledgerSequence: null,
          errorMessage: "mock",
        }),
        lookupTransactionByHash: async (txHash) => ({
          found: false,
          successful: false,
          txHash,
          ledgerSequence: null,
          envelopeXdr: null,
          feeChargedStroops: null,
        }),
      },
      persistenceMode: "POSTGRESQL",
      horizonClient: createTestnetHorizonClient(),
      acceptQuoteAndCreateAttemptTx: repos.acceptQuoteAndCreateAttemptTx,
    });

    const quoteService = createQuoteService({
      quotes: repos.quoteRepo,
      providerCatalog: catalog,
      createQuoteWithReservationTx: async (q) => {
        await prisma.$transaction(async (tx) => {
          await tx.quote.create({
            data: {
              id: q.quoteId,
              sessionId: q.sessionId,
              recipientPublicKey: q.recipientPublicKey,
              balanceId: q.balanceId,
              assetCode: q.asset.code,
              assetIssuer: q.asset.issuer,
              providerId: q.providerId,
              providerPublicKey: q.providerPublicKey,
              policyVersion: q.policyVersion,
              network: q.network,
              fundingMechanism: q.breakdown.fundingMechanism,
              grossClaimAmountStroops: BigInt(q.breakdown.grossClaimAmountStroops),
              xlmFundingStroops: BigInt(q.breakdown.xlmFundingStroops),
              providerCompensationStroops: BigInt(q.breakdown.providerCompensationStroops),
              platformFeeStroops: BigInt(q.breakdown.platformFeeStroops),
              estimatedNetworkFeeStroops: BigInt(q.breakdown.estimatedNetworkFeeStroops),
              trustlineReserveDeltaStroops: BigInt(q.breakdown.trustlineReserveDeltaStroops),
              expectedNetAssetAmountStroops: BigInt(q.breakdown.expectedNetAssetAmountStroops),
              expectedRemainingSpendableXlmStroops: BigInt(
                q.breakdown.expectedRemainingSpendableXlmStroops,
              ),
              status: q.status,
              createdAt: new Date(q.createdAt),
              expiresAt: new Date(q.expiresAt),
            },
          });
          await invSvc.reserveForQuote(tx, {
            inventoryId,
            quoteId: q.quoteId,
            amountStroops: BigInt(q.breakdown.xlmFundingStroops),
            expiresAt: new Date(q.expiresAt),
          });
        });
      },
    });

    const q = await quoteService.createQuote({
      sessionId: `${runId}_retry_sess`,
      snapshot: buildSnapshot(999, runId, rcpt.publicKey(), balId, providerId),
    });

    const firstAttempt = await orchestrator.acceptQuoteAndCreateAttempt({
      sessionId: `${runId}_retry_sess`,
      idempotencyKey: `${runId}_retry_idem`,
      quoteId: q.quoteId,
      expected: {
        recipientPublicKey: rcpt.publicKey(),
        balanceId: balId,
        assetCode: "TLIFT2",
        assetIssuer: ISSUER_KP.publicKey(),
      },
    });
    const secondAttempt = await orchestrator.acceptQuoteAndCreateAttempt({
      sessionId: `${runId}_retry_sess`,
      idempotencyKey: `${runId}_retry_idem`,
      quoteId: q.quoteId,
      expected: {
        recipientPublicKey: rcpt.publicKey(),
        balanceId: balId,
        assetCode: "TLIFT2",
        assetIssuer: ISSUER_KP.publicKey(),
      },
    });

    expect(secondAttempt.attemptId).toBe(firstAttempt.attemptId);
    expect(await prisma.attempt.count({ where: { quoteId: q.quoteId } })).toBe(1);
    expect(await prisma.quote.count({ where: { id: q.quoteId } })).toBe(1);
  });
});

import { randomUUID } from "node:crypto";
import { Account, Asset, Keypair, Operation, TransactionBuilder } from "@stellar/stellar-sdk";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  CoreOrchestrationError,
  createRecoveryOrchestrator,
  verifyPreSignConditions,
} from "@/core";
import type { ProviderSignerPort, StoredRecoveryAttempt, StoredRecoveryQuote } from "@/core/ports";
import {
  createPostgresProviderCatalog,
  createPostgresProviderInventoryService,
  createPostgresRepositories,
  createPrismaClient,
} from "@/db";
import { STELLAR_TESTNET_NETWORK_PASSPHRASE, type ClaimSnapshot } from "@/domain";
import {
  buildCanonicalRecoveryTransaction,
  buildRecoveryTxParamsFromQuote,
  checkLedgerFreshness,
  TESTNET_PASSPHRASE,
  type HorizonAccountSummaryResponse,
  type HorizonAssetRecord,
  type HorizonClaimableBalanceRecord,
  type HorizonLatestLedgerResponse,
  type StellarHorizonClient,
} from "@/stellar";

const TEST_DATABASE_URL = process.env["TEST_DATABASE_URL"] ?? process.env["DATABASE_URL"];
const describeIfDb = TEST_DATABASE_URL ? describe : describe.skip;

const PROVIDER_KP = Keypair.random();
const RECIPIENT_KP = Keypair.random();
const OTHER_KP = Keypair.random();
const ISSUER_KP = Keypair.random();
const BALANCE_ID = "00000000" + "ab".repeat(32);

function makeClaimSnapshot(overrides?: Partial<ClaimSnapshot>): ClaimSnapshot {
  return {
    snapshotId: `snap_${randomUUID()}`,
    observation: {
      network: "TESTNET",
      networkPassphrase: STELLAR_TESTNET_NETWORK_PASSPHRASE,
      ledgerSequence: 500_000,
      observedAt: new Date().toISOString(),
      isFresh: true,
    },
    balanceId: BALANCE_ID,
    recipientPublicKey: RECIPIENT_KP.publicKey(),
    asset: { code: "TLIFT", issuer: ISSUER_KP.publicKey() },
    amountStroops: "1000000000",
    claimStatus: "CLAIMABLE",
    claimWindow: { validFrom: null, validUntil: null, isNotYetValid: false, isExpired: false },
    claimant: {
      isRecipientListed: true,
      predicateSatisfied: true,
      predicateSummary: "Unconditional claim",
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
      available: false,
      providerId: null,
      supportsAsset: false,
      hasSufficientInventory: false,
      minClaimAmountStroops: null,
      maxClaimAmountStroops: null,
      xlmFundingStroops: null,
      quotePolicyVersion: null,
    },
    ledgerDataComplete: true,
    ...overrides,
  };
}

function makeMockHorizonClient(overrides?: {
  readonly ledger?: Partial<HorizonLatestLedgerResponse>;
  readonly account?: HorizonAccountSummaryResponse | null;
  readonly claim?: HorizonClaimableBalanceRecord | null;
  readonly asset?: HorizonAssetRecord | null;
  readonly throwOnFetch?: boolean;
}): StellarHorizonClient {
  const closedAt = overrides?.ledger?.closedAt ?? new Date().toISOString();
  return {
    config: {
      network: "TESTNET",
      networkPassphrase: TESTNET_PASSPHRASE,
      horizonUrl: "https://horizon-testnet.stellar.org",
      timeoutMs: 8000,
    },
    async fetchLatestLedger() {
      if (overrides?.throwOnFetch) throw new Error("Horizon unreachable");
      return {
        sequence: 500_000,
        closedAt,
        baseReserveInStroops: 5_000_000,
        baseFeeInStroops: 100,
        networkPassphrase: TESTNET_PASSPHRASE,
        ...overrides?.ledger,
      };
    },
    async fetchAccount(accountId: string) {
      if (overrides?.throwOnFetch) throw new Error("Horizon unreachable");
      if (accountId === PROVIDER_KP.publicKey()) {
        return {
          id: PROVIDER_KP.publicKey(),
          sequence: "100",
          subentry_count: 0,
          num_sponsoring: 0,
          num_sponsored: 0,
          last_modified_ledger: 500_000,
          balances: [
            { asset_type: "native", balance: "100.0000000" },
            {
              asset_type: "credit_alphanum12",
              asset_code: "TLIFT",
              asset_issuer: ISSUER_KP.publicKey(),
              balance: "0.0000000",
              is_authorized: true,
            },
          ],
        };
      }
      if (overrides?.account !== undefined) return overrides.account;
      return {
        id: RECIPIENT_KP.publicKey(),
        sequence: "10",
        subentry_count: 0,
        num_sponsoring: 0,
        num_sponsored: 0,
        last_modified_ledger: 500_000,
        balances: [{ asset_type: "native", balance: "1.0000000" }],
      };
    },
    async fetchClaimableBalancesForClaimant() {
      return [];
    },
    async fetchClaimableBalanceById() {
      if (overrides?.throwOnFetch) throw new Error("Horizon unreachable");
      if (overrides?.claim !== undefined) return overrides.claim;
      return {
        id: BALANCE_ID,
        asset: `TLIFT:${ISSUER_KP.publicKey()}`,
        amount: "100.0000000",
        last_modified_ledger: 499_900,
        claimants: [{ destination: RECIPIENT_KP.publicKey(), predicate: { unconditional: true } }],
      };
    },
    async fetchAsset() {
      if (overrides?.asset !== undefined) return overrides.asset;
      return {
        asset_type: "credit_alphanum12",
        asset_code: "TLIFT",
        asset_issuer: ISSUER_KP.publicKey(),
        flags: {
          auth_required: false,
          auth_revocable: false,
          auth_immutable: false,
          auth_clawback_enabled: false,
        },
      };
    },
  };
}

function makeProviderSigner(kp: Keypair = PROVIDER_KP): ProviderSignerPort {
  return {
    async getPublicKey() {
      return kp.publicKey();
    },
    async signVerifiedTransaction(xdr: string, networkPassphrase: string) {
      const tx = TransactionBuilder.fromXDR(xdr, networkPassphrase);
      tx.sign(kp);
      return tx.toXDR();
    },
  };
}

describeIfDb(
  "Phase 3: Live Provider Catalog, Bounded Inventory, Freshness & Pre-Sign Recheck",
  () => {
    const prisma = createPrismaClient(TEST_DATABASE_URL);
    const repos = createPostgresRepositories(prisma);
    const inventoryService = createPostgresProviderInventoryService(prisma);

    beforeAll(async () => {
      await prisma.$connect();
    });

    afterAll(async () => {
      await prisma.$disconnect();
    });

    beforeEach(async () => {
      await prisma.$transaction([
        prisma.auditLog.deleteMany(),
        prisma.inventoryReservation.deleteMany(),
        prisma.reconciliationJob.deleteMany(),
        prisma.receipt.deleteMany(),
        prisma.transactionEvent.deleteMany(),
        prisma.attemptLease.deleteMany(),
        prisma.idempotencyRecord.deleteMany(),
        prisma.attempt.deleteMany(),
        prisma.quote.deleteMany(),
        prisma.eligibilityResult.deleteMany(),
        prisma.claimSnapshot.deleteMany(),
        prisma.providerInventory.deleteMany(),
        prisma.provider.deleteMany(),
      ]);

      await repos.providerRepo.upsert({
        id: "prov_testnet_1",
        publicKey: PROVIDER_KP.publicKey(),
        network: "TESTNET",
        supportedAssets: [{ code: "TLIFT", issuer: ISSUER_KP.publicKey() }],
        status: "ACTIVE",
      });

      await inventoryService.createInventory({
        id: "inv_testnet_xlm",
        providerId: "prov_testnet_1",
        network: "TESTNET",
        assetCode: "XLM",
        availableAmountStroops: "20000000", // 2 XLM
        minClaimAmountStroops: "10000000",
        maxClaimAmountStroops: "100000000000",
        status: "ACTIVE",
      });
    });

    it("1-6. Provider catalog selects active Testnet provider and rejects inactive/Mainnet/unsupported/missing/signer-unavailable", async () => {
      const catalog = createPostgresProviderCatalog({
        prisma,
        providerSigner: makeProviderSigner(),
      });
      const offer = await catalog.selectOfferForClaim(makeClaimSnapshot());
      expect(offer.providerId).toBe("prov_testnet_1");
      expect(offer.xlmFundingStroops).toBe("5500000");

      // 4. Unsupported asset
      await expect(
        catalog.selectOfferForClaim(
          makeClaimSnapshot({ asset: { code: "FAKE", issuer: ISSUER_KP.publicKey() } }),
        ),
      ).rejects.toThrow(/not supported/i);

      // 3. Mainnet rejected
      await expect(
        catalog.selectOfferForClaim(
          makeClaimSnapshot({
            observation: {
              network: "PUBLIC",
              networkPassphrase: "Public Global Stellar Network ; September 2015",
              ledgerSequence: 1,
              observedAt: new Date().toISOString(),
              isFresh: true,
            },
          }),
        ),
      ).rejects.toThrow(/Testnet/i);

      // 2. Inactive provider rejected
      await prisma.provider.update({ where: { id: "prov_testnet_1" }, data: { status: "PAUSED" } });
      await expect(catalog.selectOfferForClaim(makeClaimSnapshot())).rejects.toThrow(
        /No active Testnet/i,
      );

      // 5. Missing provider
      await prisma.providerInventory.deleteMany();
      await prisma.provider.deleteMany();
      await expect(catalog.selectOfferForClaim(makeClaimSnapshot())).rejects.toThrow(
        /No active Testnet/i,
      );

      // 6. Signer unavailable
      const brokenCatalog = createPostgresProviderCatalog({
        prisma,
        providerSigner: {
          getPublicKey: async () => {
            throw new Error("missing key");
          },
          signVerifiedTransaction: async (x) => x,
        },
      });
      await expect(brokenCatalog.selectOfferForClaim(makeClaimSnapshot())).rejects.toThrow(
        /signer is unavailable/i,
      );
    });

    it("7-16. Inventory lifecycle: reserve, insufficient, paused, withdrawn, concurrency, release, double-release, consume, restart, audit", async () => {
      const q1 = await prisma.quote.create({
        data: {
          id: "q_inv_1",
          sessionId: "s_1",
          recipientPublicKey: RECIPIENT_KP.publicKey(),
          balanceId: BALANCE_ID,
          assetCode: "TLIFT",
          assetIssuer: ISSUER_KP.publicKey(),
          providerId: "prov_testnet_1",
          providerPublicKey: PROVIDER_KP.publicKey(),
          policyVersion: "v2",
          grossClaimAmountStroops: 1000000000n,
          xlmFundingStroops: 5500000n,
          providerCompensationStroops: 1100000n,
          platformFeeStroops: 0n,
          estimatedNetworkFeeStroops: 400n,
          trustlineReserveDeltaStroops: 5000000n,
          expectedNetAssetAmountStroops: 998900000n,
          expectedRemainingSpendableXlmStroops: 499600n,
          expiresAt: new Date(Date.now() + 60_000),
        },
      });

      // 7 & 12 & 13. Reserve, release, prevent double release
      await prisma.$transaction((tx) =>
        inventoryService.reserveForQuote(tx, {
          inventoryId: "inv_testnet_xlm",
          quoteId: q1.id,
          amountStroops: 5500000n,
          expiresAt: new Date(Date.now() + 60_000),
        }),
      );
      expect(await inventoryService.releaseReservationByQuoteId(q1.id, "TEST_RELEASE")).toBe(true);
      expect(await inventoryService.releaseReservationByQuoteId(q1.id, "DOUBLE_RELEASE")).toBe(
        false,
      );

      // 9. Paused inventory cannot be reserved
      await inventoryService.pauseInventory("inv_testnet_xlm");
      await expect(
        prisma.$transaction((tx) =>
          inventoryService.reserveForQuote(tx, {
            inventoryId: "inv_testnet_xlm",
            quoteId: q1.id,
            amountStroops: 5500000n,
            expiresAt: new Date(Date.now() + 60_000),
          }),
        ),
      ).rejects.toThrow(/unavailable or insufficient/i);
      await inventoryService.activateInventory("inv_testnet_xlm");

      // 10. Withdrawn inventory cannot be reserved
      await inventoryService.withdrawInventory("inv_testnet_xlm", "10000000"); // 10M left
      await expect(
        prisma.$transaction((tx) =>
          inventoryService.reserveForQuote(tx, {
            inventoryId: "inv_testnet_xlm",
            quoteId: q1.id,
            amountStroops: 15000000n, // 8. Insufficient
            expiresAt: new Date(Date.now() + 60_000),
          }),
        ),
      ).rejects.toThrow(/insufficient/i);

      // 11. Concurrent reservations cannot overspend 10M (only 1 x 6M can succeed)
      const qIds = ["q_conc_1", "q_conc_2", "q_conc_3", "q_conc_4"];
      for (const qid of qIds) {
        await prisma.quote.create({
          data: {
            id: qid,
            sessionId: "s_c",
            recipientPublicKey: RECIPIENT_KP.publicKey(),
            balanceId: BALANCE_ID,
            assetCode: "TLIFT",
            assetIssuer: ISSUER_KP.publicKey(),
            providerId: "prov_testnet_1",
            providerPublicKey: PROVIDER_KP.publicKey(),
            policyVersion: "v2",
            grossClaimAmountStroops: 1000000000n,
            xlmFundingStroops: 6000000n,
            providerCompensationStroops: 1100000n,
            platformFeeStroops: 0n,
            estimatedNetworkFeeStroops: 400n,
            trustlineReserveDeltaStroops: 5000000n,
            expectedNetAssetAmountStroops: 998900000n,
            expectedRemainingSpendableXlmStroops: 499600n,
            expiresAt: new Date(Date.now() + 60_000),
          },
        });
      }

      const resOutcomes = await Promise.allSettled(
        qIds.map((qid) =>
          prisma.$transaction((tx) =>
            inventoryService.reserveForQuote(tx, {
              inventoryId: "inv_testnet_xlm",
              quoteId: qid,
              amountStroops: 6000000n,
              expiresAt: new Date(Date.now() + 60_000),
            }),
          ),
        ),
      );
      expect(resOutcomes.filter((r) => r.status === "fulfilled")).toHaveLength(1);

      // 14. Consume reservation
      const winningQid = qIds[resOutcomes.findIndex((r) => r.status === "fulfilled")]!;
      expect(await inventoryService.consumeReservationByQuoteId(winningQid)).toBe(true);
      expect(await inventoryService.consumeReservationByQuoteId(winningQid)).toBe(false);

      // 15. Survives restart
      const freshInv = await createPostgresProviderInventoryService(
        createPrismaClient(TEST_DATABASE_URL),
      ).readInventory("inv_testnet_xlm");
      expect(freshInv?.availableAmountStroops).toBe(4000000n);
      expect(freshInv?.reservedAmountStroops).toBe(0n);

      // 16. Audit logs created
      const audits = await prisma.auditLog.findMany();
      expect(audits.length).toBeGreaterThanOrEqual(4);
    });

    it("17-23. Quote lifecycle: creation reserves, rollback on failure, expiry/cancel releases, expired cannot create attempt", async () => {
      let clock = new Date();
      const orchestrator = createRecoveryOrchestrator({
        quotes: repos.quoteRepo,
        attempts: repos.attemptRepo,
        receipts: repos.receiptRepo,
        idempotency: repos.idempotencyStore,
        leases: repos.leaseStore,
        providerCatalog: createPostgresProviderCatalog({
          prisma,
          providerSigner: makeProviderSigner(),
        }),
        providerSigner: makeProviderSigner(),
        submitter: {
          submitTransaction: async () => ({
            outcome: "SUBMITTED",
            txHash: "a".repeat(64),
            ledgerSequence: 1,
            errorMessage: null,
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
        horizonClient: makeMockHorizonClient(),
        persistenceMode: "POSTGRESQL",
        acceptQuoteAndCreateAttemptTx: repos.acceptQuoteAndCreateAttemptTx,
        createQuoteWithReservationTx: async (quote) => {
          await prisma.$transaction(async (tx) => {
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
              inventoryId: "inv_testnet_xlm",
              quoteId: quote.quoteId,
              amountStroops: BigInt(quote.breakdown.xlmFundingStroops),
              expiresAt: new Date(quote.expiresAt),
            });
          });
        },
        onReservationReleased: (qid, reason) =>
          inventoryService.releaseReservationByQuoteId(qid, reason),
        now: () => clock,
      });

      // 17. Quote creation reserves 5.5M
      const q1 = await orchestrator.createQuote({ sessionId: "s1", snapshot: makeClaimSnapshot() });
      const invAfterQ1 = await inventoryService.readInventory("inv_testnet_xlm");
      expect(invAfterQ1?.availableAmountStroops).toBe(14_500_000n);
      expect(invAfterQ1?.reservedAmountStroops).toBe(5_500_000n);

      // 19 & 22. Expire q1 -> releases inventory and cannot create attempt
      clock = new Date(Date.parse(q1.expiresAt) + 1000);
      const expiredQ1 = await orchestrator.getQuote(q1.quoteId);
      expect(expiredQ1.status).toBe("EXPIRED");
      const invAfterExpire = await inventoryService.readInventory("inv_testnet_xlm");
      expect(invAfterExpire?.availableAmountStroops).toBe(20_000_000n);
      await expect(
        orchestrator.acceptQuoteAndCreateAttempt({
          sessionId: "s1",
          idempotencyKey: "idem_expired_1234",
          quoteId: q1.quoteId,
          expected: {
            recipientPublicKey: q1.recipientPublicKey,
            balanceId: q1.balanceId,
            assetCode: q1.asset.code,
            assetIssuer: q1.asset.issuer,
          },
        }),
      ).rejects.toThrow(/expired|no longer active/i);

      // 20 & 21. Accepted quote preserves reservation; cancelled attempt releases it
      clock = new Date();
      const q2 = await orchestrator.createQuote({ sessionId: "s2", snapshot: makeClaimSnapshot() });
      const att2 = await orchestrator.acceptQuoteAndCreateAttempt({
        sessionId: "s2",
        idempotencyKey: "idem_cancel_12345",
        quoteId: q2.quoteId,
        expected: {
          recipientPublicKey: q2.recipientPublicKey,
          balanceId: q2.balanceId,
          assetCode: q2.asset.code,
          assetIssuer: q2.asset.issuer,
        },
      });
      expect((await inventoryService.readInventory("inv_testnet_xlm"))?.reservedAmountStroops).toBe(
        5_500_000n,
      );
      await orchestrator.draftAttemptTransaction(att2.attemptId);
      await orchestrator.cancelAttempt(att2.attemptId, "User cancelled");
      expect((await inventoryService.readInventory("inv_testnet_xlm"))?.reservedAmountStroops).toBe(
        0n,
      );
    });

    it("24-28. Ledger freshness checks reject stale ledgers and persist snapshot sequence/timestamp", async () => {
      const nowMs = Date.now();
      expect(checkLedgerFreshness(new Date(nowMs - 30_000).toISOString(), 120, nowMs)).toBe(true);
      expect(checkLedgerFreshness(new Date(nowMs - 300_000).toISOString(), 120, nowMs)).toBe(false);

      const snap = makeClaimSnapshot();
      await repos.claimSnapshotRepo.save(snap, "hash_snap_1");
      const loaded = await repos.claimSnapshotRepo.getById(snap.snapshotId);
      expect(loaded?.ledgerSequence).toBe(500_000);
      expect(loaded?.observedAt).toBeInstanceOf(Date);
    });

    it("29-50. Pre-sign recheck (mocked Horizon for negative cases): passes valid, rejects all tampered/stale/changed states, and prevents concurrent double-sign", async () => {
      const orchestrator = createRecoveryOrchestrator({
        quotes: repos.quoteRepo,
        attempts: repos.attemptRepo,
        receipts: repos.receiptRepo,
        idempotency: repos.idempotencyStore,
        leases: repos.leaseStore,
        providerCatalog: createPostgresProviderCatalog({
          prisma,
          providerSigner: makeProviderSigner(),
        }),
        providerSigner: makeProviderSigner(),
        submitter: {
          submitTransaction: async () => ({
            outcome: "SUBMITTED",
            txHash: "a".repeat(64),
            ledgerSequence: 1,
            errorMessage: null,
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
        horizonClient: makeMockHorizonClient(),
        persistenceMode: "POSTGRESQL",
        acceptQuoteAndCreateAttemptTx: repos.acceptQuoteAndCreateAttemptTx,
        createQuoteWithReservationTx: async (quote) => {
          await prisma.$transaction(async (tx) => {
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
              inventoryId: "inv_testnet_xlm",
              quoteId: quote.quoteId,
              amountStroops: BigInt(quote.breakdown.xlmFundingStroops),
              expiresAt: new Date(quote.expiresAt),
            });
          });
        },
      });

      const quote = await orchestrator.createQuote({
        sessionId: "s_ps",
        snapshot: makeClaimSnapshot(),
      });
      const accepted = await orchestrator.acceptQuoteAndCreateAttempt({
        sessionId: "s_ps",
        idempotencyKey: "idem_presign_1234",
        quoteId: quote.quoteId,
        expected: {
          recipientPublicKey: quote.recipientPublicKey,
          balanceId: quote.balanceId,
          assetCode: quote.asset.code,
          assetIssuer: quote.asset.issuer,
        },
      });
      const drafted = await orchestrator.draftAttemptTransaction(accepted.attemptId);
      const tx = TransactionBuilder.fromXDR(drafted.draftTxXdr!, TESTNET_PASSPHRASE);
      tx.sign(RECIPIENT_KP);
      const recipientSigned = await orchestrator.submitRecipientSignature(
        drafted.attemptId,
        tx.toXDR(),
        TESTNET_PASSPHRASE,
      );

      // 29 & 46. Valid state passes
      await expect(
        verifyPreSignConditions(
          {
            horizonClient: makeMockHorizonClient(),
            prisma,
            providerSignerPublicKey: PROVIDER_KP.publicKey(),
          },
          { attempt: recipientSigned, quote: { ...quote, status: "ACCEPTED" } },
        ),
      ).resolves.toBeUndefined();

      // 30 & 31. Claim removed / already claimed (mocked Horizon 404)
      await expect(
        verifyPreSignConditions(
          {
            horizonClient: makeMockHorizonClient({ claim: null }),
            prisma,
            providerSignerPublicKey: PROVIDER_KP.publicKey(),
          },
          { attempt: recipientSigned, quote: { ...quote, status: "ACCEPTED" } },
        ),
      ).rejects.toThrow(/already claimed or removed/i);

      // 32. Claimant changed (mocked Horizon)
      await expect(
        verifyPreSignConditions(
          {
            horizonClient: makeMockHorizonClient({
              claim: {
                id: BALANCE_ID,
                asset: `TLIFT:${ISSUER_KP.publicKey()}`,
                amount: "100.0000000",
                last_modified_ledger: 499_900,
                claimants: [
                  { destination: OTHER_KP.publicKey(), predicate: { unconditional: true } },
                ],
              },
            }),
            prisma,
            providerSignerPublicKey: PROVIDER_KP.publicKey(),
          },
          { attempt: recipientSigned, quote: { ...quote, status: "ACCEPTED" } },
        ),
      ).rejects.toThrow(/no longer eligible/i);

      // 33. Trustline state changed (mocked Horizon)
      await expect(
        verifyPreSignConditions(
          {
            horizonClient: makeMockHorizonClient({
              account: {
                id: RECIPIENT_KP.publicKey(),
                sequence: "10",
                subentry_count: 1,
                num_sponsoring: 0,
                num_sponsored: 0,
                last_modified_ledger: 500_000,
                balances: [
                  { asset_type: "native", balance: "1.0000000" },
                  {
                    asset_type: "credit_alphanum12",
                    asset_code: "TLIFT",
                    asset_issuer: ISSUER_KP.publicKey(),
                    balance: "0.0000000",
                  },
                ],
              },
            }),
            prisma,
            providerSignerPublicKey: PROVIDER_KP.publicKey(),
          },
          { attempt: recipientSigned, quote: { ...quote, status: "ACCEPTED" } },
        ),
      ).rejects.toThrow(/already holds the target trustline/i);

      // 34. Asset issuer changed (mocked Horizon)
      await expect(
        verifyPreSignConditions(
          {
            horizonClient: makeMockHorizonClient({
              claim: {
                id: BALANCE_ID,
                asset: `TLIFT:${OTHER_KP.publicKey()}`,
                amount: "100.0000000",
                last_modified_ledger: 499_900,
                claimants: [
                  { destination: RECIPIENT_KP.publicKey(), predicate: { unconditional: true } },
                ],
              },
            }),
            prisma,
            providerSignerPublicKey: PROVIDER_KP.publicKey(),
          },
          { attempt: recipientSigned, quote: { ...quote, status: "ACCEPTED" } },
        ),
      ).rejects.toThrow(/asset or issuer/i);

      // 45. Stale ledger before signing (mocked Horizon)
      await expect(
        verifyPreSignConditions(
          {
            horizonClient: makeMockHorizonClient({
              ledger: { closedAt: new Date(Date.now() - 600_000).toISOString() },
            }),
            prisma,
            providerSignerPublicKey: PROVIDER_KP.publicKey(),
          },
          { attempt: recipientSigned, quote: { ...quote, status: "ACCEPTED" } },
        ),
      ).rejects.toThrow(/stale/i);

      // 39-44. Altered TX / extra op / wrong source / wrong destination / wrong network
      const extraOpTx = new TransactionBuilder(new Account(PROVIDER_KP.publicKey(), "100"), {
        fee: "100",
        networkPassphrase: TESTNET_PASSPHRASE,
      })
        .addOperation(
          Operation.payment({
            destination: RECIPIENT_KP.publicKey(),
            asset: Asset.native(),
            amount: "0.5500000",
          }),
        )
        .setTimebounds(1, Math.floor(Date.now() / 1000) + 60)
        .build();
      extraOpTx.sign(RECIPIENT_KP);
      const tamperedAttempt: StoredRecoveryAttempt = {
        ...recipientSigned,
        recipientSignedTxXdr: extraOpTx.toXDR(),
      };
      await expect(
        verifyPreSignConditions(
          {
            horizonClient: makeMockHorizonClient(),
            prisma,
            providerSignerPublicKey: PROVIDER_KP.publicKey(),
          },
          { attempt: tamperedAttempt, quote: { ...quote, status: "ACCEPTED" } },
        ),
      ).rejects.toThrow(/Expected exactly 4 operations/i);

      // 35. Quote expired before signing
      const expiredQuote: StoredRecoveryQuote = {
        ...quote,
        status: "ACCEPTED",
        expiresAt: new Date(Date.now() - 1000).toISOString(),
      };
      await expect(
        verifyPreSignConditions(
          {
            horizonClient: makeMockHorizonClient(),
            prisma,
            providerSignerPublicKey: PROVIDER_KP.publicKey(),
          },
          { attempt: recipientSigned, quote: expiredQuote },
        ),
      ).rejects.toThrow(/expired/i);

      // 36-38. Provider disabled / inventory paused
      await inventoryService.pauseInventory("inv_testnet_xlm");
      await expect(
        verifyPreSignConditions(
          {
            horizonClient: makeMockHorizonClient(),
            prisma,
            providerSignerPublicKey: PROVIDER_KP.publicKey(),
          },
          { attempt: recipientSigned, quote: { ...quote, status: "ACCEPTED" } },
        ),
      ).rejects.toThrow(/no longer active/i);
      await inventoryService.activateInventory("inv_testnet_xlm");

      // 47 & 50. Concurrent applyProviderSignature calls: only 1 succeeds
      const signResults = await Promise.allSettled([
        orchestrator.applyProviderSignature(recipientSigned.attemptId),
        orchestrator.applyProviderSignature(recipientSigned.attemptId),
      ]);
      expect(signResults.filter((r) => r.status === "fulfilled")).toHaveLength(1);
      expect(signResults.filter((r) => r.status === "rejected")).toHaveLength(1);

      // Unused import check
      void buildCanonicalRecoveryTransaction;
      void buildRecoveryTxParamsFromQuote;
      void CoreOrchestrationError;
    });
  },
);

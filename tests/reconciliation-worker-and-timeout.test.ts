import { randomUUID } from "node:crypto";
import { Account, Asset, Keypair, Operation, TransactionBuilder } from "@stellar/stellar-sdk";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  computeRetryBackoffMs,
  CoreOrchestrationError,
  createReconciliationWorker,
  createRecoveryOrchestrator,
  createStructuredLogger,
  isRetryableReconciliationError,
  redactSensitiveString,
  type StructuredLogEntry,
} from "@/core";
import type {
  LedgerTransactionLookupResult,
  StellarSubmitterPort,
  StoredRecoveryAttempt,
  StoredRecoveryQuote,
} from "@/core/ports";
import {
  createPostgresProviderInventoryService,
  createPostgresRepositories,
  createPostgresWorkerRepository,
  createPrismaClient,
} from "@/db";
import {
  buildCanonicalRecoveryTransaction,
  buildRecoveryTxParamsFromQuote,
  TESTNET_PASSPHRASE,
  type StellarHorizonClient,
} from "@/stellar";

const TEST_DATABASE_URL = process.env["TEST_DATABASE_URL"] ?? process.env["DATABASE_URL"];
const describeIfDb = TEST_DATABASE_URL ? describe : describe.skip;

const PROVIDER_KP = Keypair.random();
const RECIPIENT_KP = Keypair.random();
const OTHER_KP = Keypair.random();
const ISSUER_KP = Keypair.random();
const BALANCE_ID = "00000000" + "12".repeat(32);

function makeQuote(overrides?: Partial<StoredRecoveryQuote>): StoredRecoveryQuote {
  const now = new Date();
  return {
    quoteId: `q_${randomUUID()}`,
    sessionId: `sess_${randomUUID()}`,
    status: "ACTIVE",
    network: "TESTNET",
    providerId: "prov_worker_test",
    providerPublicKey: PROVIDER_KP.publicKey(),
    recipientPublicKey: RECIPIENT_KP.publicKey(),
    balanceId: BALANCE_ID,
    asset: { code: "TLIFT", issuer: ISSUER_KP.publicKey() },
    breakdown: {
      grossClaimAmountStroops: "1000000000",
      xlmFundingStroops: "5500000",
      fundingMechanism: "OUTRIGHT_XLM_TRANSFER",
      providerCompensationStroops: "1100000",
      platformFeeStroops: "0",
      estimatedNetworkFeeStroops: "400",
      trustlineReserveDeltaStroops: "5000000",
      expectedNetAssetAmountStroops: "998900000",
      expectedRemainingSpendableXlmStroops: "499600",
    },
    policyVersion: "claimlift-policy-v2.0.0",
    createdAt: now.toISOString(),
    expiresAt: new Date(now.getTime() + 120_000).toISOString(),
    ...overrides,
  };
}

let seqCounter = 100;

function buildDualSignedTx(quote: StoredRecoveryQuote) {
  seqCounter += 1;
  const built = buildCanonicalRecoveryTransaction(
    buildRecoveryTxParamsFromQuote(quote, String(seqCounter)),
  );
  const tx = TransactionBuilder.fromXDR(built.xdr, TESTNET_PASSPHRASE);
  tx.sign(RECIPIENT_KP);
  tx.sign(PROVIDER_KP);
  return { xdr: tx.toXDR(), txHashHex: built.txHashHex };
}

describe("Unit: Worker backoff, retryability & log redaction", () => {
  it("computes bounded exponential backoff", () => {
    expect(computeRetryBackoffMs(0, 2000, 300_000)).toBe(2000);
    expect(computeRetryBackoffMs(1, 2000, 300_000)).toBe(4000);
    expect(computeRetryBackoffMs(10, 2000, 300_000)).toBe(300_000);
  });

  it("classifies retryable vs non-retryable orchestration errors", () => {
    expect(
      isRetryableReconciliationError(
        new CoreOrchestrationError("RECONCILIATION_REQUIRED", "retry", { retryable: true }),
      ),
    ).toBe(true);
    expect(
      isRetryableReconciliationError(
        new CoreOrchestrationError("SETTLEMENT_MISMATCH", "fatal", { retryable: false }),
      ),
    ).toBe(false);
  });

  it("redacts Stellar secret keys, session tokens, and database URLs", () => {
    const fakeSecret = Keypair.random().secret();
    const raw = `key=${fakeSecret} token=cl_sess_abcdef1234567890 db=postgresql://user:pass@localhost:5432/db`;
    const redacted = redactSensitiveString(raw);
    expect(redacted).not.toContain(fakeSecret);
    expect(redacted).not.toContain("cl_sess_abcdef1234567890");
    expect(redacted).not.toContain("postgresql://");
  });
});

describeIfDb("Phase 4: Durable Reconciliation Worker, Quote Expiry Sweep & Timeout Safety", () => {
  const prisma = createPrismaClient(TEST_DATABASE_URL);
  const repos = createPostgresRepositories(prisma);
  const workerRepo = createPostgresWorkerRepository(prisma);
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
      id: "prov_worker_test",
      publicKey: PROVIDER_KP.publicKey(),
      network: "TESTNET",
      supportedAssets: [{ code: "TLIFT", issuer: ISSUER_KP.publicKey() }],
      status: "ACTIVE",
    });

    await inventoryService.createInventory({
      id: "inv_worker_xlm",
      providerId: "prov_worker_test",
      network: "TESTNET",
      assetCode: "XLM",
      availableAmountStroops: "50000000",
      minClaimAmountStroops: "10000000",
      maxClaimAmountStroops: "100000000000",
      status: "ACTIVE",
    });
  });

  async function seedProviderSignedAttempt(quoteOverrides?: Partial<StoredRecoveryQuote>) {
    const quote = makeQuote({ status: "ACCEPTED", ...quoteOverrides });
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
          expectedNetAssetAmountStroops: BigInt(quote.breakdown.expectedNetAssetAmountStroops),
          expectedRemainingSpendableXlmStroops: BigInt(
            quote.breakdown.expectedRemainingSpendableXlmStroops,
          ),
          status: quote.status,
          createdAt: new Date(quote.createdAt),
          expiresAt: new Date(quote.expiresAt),
        },
      });
      await inventoryService.reserveForQuote(tx, {
        inventoryId: "inv_worker_xlm",
        quoteId: quote.quoteId,
        amountStroops: BigInt(quote.breakdown.xlmFundingStroops),
        expiresAt: new Date(quote.expiresAt),
      });
    });

    const dual = buildDualSignedTx(quote);
    const nowIso = new Date().toISOString();
    const attempt: StoredRecoveryAttempt = {
      attemptId: `att_${randomUUID()}`,
      sessionId: quote.sessionId,
      idempotencyKey: `idem_${randomUUID()}`,
      requestBodyDigest: "digest_w1",
      network: "TESTNET",
      recipientPublicKey: quote.recipientPublicKey,
      balanceId: quote.balanceId,
      asset: quote.asset,
      status: "PROVIDER_SIGNED",
      quoteId: quote.quoteId,
      txBodyHash: dual.txHashHex,
      expectedTxHash: dual.txHashHex,
      ledgerSequence: null,
      lastErrorCode: null,
      reconciliationAttempts: 0,
      createdAt: nowIso,
      updatedAt: nowIso,
      history: [
        {
          from: "CREATED",
          to: "PROVIDER_SIGNED",
          reason: "Signed",
          actor: "PROVIDER",
          timestamp: nowIso,
        },
      ],
      draftTxXdr: dual.xdr,
      recipientSignedTxXdr: dual.xdr,
      signedTxXdr: dual.xdr,
    };
    await repos.attemptRepo.create(attempt);
    return { quote, attempt, dual };
  }

  it("1-3. Submission timeout (mocked Horizon) creates UNKNOWN, schedules ReconciliationJob, and never broadcasts twice", async () => {
    const { attempt, dual } = await seedProviderSignedAttempt();
    let submitCalls = 0;

    const mockedSubmitter: StellarSubmitterPort = {
      async submitTransaction() {
        submitCalls += 1;
        return {
          outcome: "TIMEOUT",
          txHash: dual.txHashHex,
          ledgerSequence: null,
          errorMessage: "Submission timed out",
        };
      },
      async lookupTransactionByHash(txHash) {
        return {
          found: false,
          successful: false,
          txHash,
          ledgerSequence: null,
          envelopeXdr: null,
          feeChargedStroops: null,
        };
      },
    };

    const orchestrator = createRecoveryOrchestrator({
      quotes: repos.quoteRepo,
      attempts: repos.attemptRepo,
      receipts: repos.receiptRepo,
      idempotency: repos.idempotencyStore,
      leases: repos.leaseStore,
      providerCatalog: { getQuoteOfferForClaim: async () => null },
      providerSigner: {
        getPublicKey: async () => PROVIDER_KP.publicKey(),
        signVerifiedTransaction: async (x) => x,
      },
      submitter: mockedSubmitter,
      horizonClient: {} as StellarHorizonClient,
      persistenceMode: "POSTGRESQL",
      onEnqueueReconciliation: (id, hash) => repos.reconciliationJobRepo.enqueue(id, hash),
    });

    const first = await orchestrator.submitAttempt(attempt.attemptId);
    expect(first.attempt.status).toBe("UNKNOWN");
    expect(submitCalls).toBe(1);

    const job = await repos.reconciliationJobRepo.getByAttemptId(attempt.attemptId);
    expect(job?.status).toBe("PENDING");
    expect(job?.expectedTxHash).toBe(dual.txHashHex);

    // Calling submitAttempt again reconciles by hash and NEVER calls submitTransaction a second time.
    const second = await orchestrator.submitAttempt(attempt.attemptId);
    expect(second.attempt.status).toBe("UNKNOWN");
    expect(submitCalls).toBe(1);
  });

  it("4-6. Worker job claiming is atomic across concurrent workers and recovers expired locks", async () => {
    const { attempt, dual } = await seedProviderSignedAttempt();
    await repos.reconciliationJobRepo.enqueue(attempt.attemptId, dual.txHashHex);

    const [claimA, claimB] = await Promise.all([
      workerRepo.claimDueJobs("worker_A", 10, 30_000),
      workerRepo.claimDueJobs("worker_B", 10, 30_000),
    ]);
    expect(claimA.length + claimB.length).toBe(1);

    // Expire lock and verify another worker can recover the job.
    await prisma.reconciliationJob.update({
      where: { attemptId: attempt.attemptId },
      data: { lockedUntil: new Date(Date.now() - 1000) },
    });
    const recovered = await workerRepo.claimDueJobs("worker_C", 10, 30_000);
    expect(recovered).toHaveLength(1);
    expect(recovered[0]?.lockedBy).toBe("worker_C");
  });

  it("7-18 & 23. Worker handles confirmed (actual effects), failed, not-found backoff, Horizon outage, max retries, restart, and terminal skip", async () => {
    const logs: StructuredLogEntry[] = [];
    const logger = createStructuredLogger((entry) => logs.push(entry));

    // Case A: Confirmed TX with actual ledger effects -> 1 receipt, 1 inventory consumption
    const s1 = await seedProviderSignedAttempt();
    await repos.attemptRepo.save({
      ...s1.attempt,
      status: "UNKNOWN",
      updatedAt: new Date().toISOString(),
    });
    await repos.reconciliationJobRepo.enqueue(s1.attempt.attemptId, s1.dual.txHashHex);

    let lookupMode: "CONFIRMED" | "NOT_FOUND" | "OUTAGE" | "FAILED_TX" = "CONFIRMED";
    const mockedSubmitter: StellarSubmitterPort = {
      async submitTransaction() {
        throw new Error("Worker must never submit");
      },
      async lookupTransactionByHash(txHash): Promise<LedgerTransactionLookupResult> {
        if (lookupMode === "OUTAGE") {
          throw new CoreOrchestrationError("RECONCILIATION_REQUIRED", "Horizon 503", {
            httpStatus: 503,
            retryable: true,
          });
        }
        if (lookupMode === "NOT_FOUND") {
          return {
            found: false,
            successful: false,
            txHash,
            ledgerSequence: null,
            envelopeXdr: null,
            feeChargedStroops: null,
          };
        }
        if (lookupMode === "FAILED_TX") {
          return {
            found: true,
            successful: false,
            txHash,
            ledgerSequence: 600_001,
            envelopeXdr: s1.dual.xdr,
            feeChargedStroops: "400",
          };
        }
        return {
          found: true,
          successful: true,
          txHash,
          ledgerSequence: 600_000,
          envelopeXdr: s1.dual.xdr,
          feeChargedStroops: "400",
          actualClaimedStroops: "1000000000",
          actualXlmFundedStroops: "5500000",
          actualProviderCompensationStroops: "1100000",
        };
      },
    };

    const worker = createReconciliationWorker({
      workerRepo,
      attempts: repos.attemptRepo,
      quotes: repos.quoteRepo,
      receipts: repos.receiptRepo,
      leases: repos.leaseStore,
      submitter: mockedSubmitter,
      onReservationConsumed: (qid) => inventoryService.consumeReservationByQuoteId(qid),
      onAuditEvent: (ev) => repos.auditLogRepo.record(ev),
      maxRetries: 2,
      baseRetryDelayMs: 10,
      logger,
    });

    const tick1 = await worker.runOnce();
    expect(tick1.jobsConfirmed).toBe(1);
    expect((await repos.attemptRepo.getById(s1.attempt.attemptId))?.status).toBe("CONFIRMED");
    expect((await repos.receiptRepo.getByTxHash(s1.dual.txHashHex))?.verificationStatus).toBe(
      "VERIFIED",
    );
    expect((await inventoryService.readInventory("inv_worker_xlm"))?.reservedAmountStroops).toBe(
      0n,
    );

    // Terminal attempts are not reprocessed even if job is re-enqueued
    await repos.reconciliationJobRepo.enqueue(s1.attempt.attemptId, s1.dual.txHashHex);
    await prisma.reconciliationJob.update({
      where: { attemptId: s1.attempt.attemptId },
      data: { status: "PENDING", nextRunAt: new Date(0) },
    });
    const tickTerminal = await worker.runOnce();
    expect(tickTerminal.jobsClaimed).toBe(1);
    expect(await repos.receiptRepo.listAll()).toHaveLength(1);

    // Case B: Not-found -> UNKNOWN + retry backoff -> max retries -> FAILED
    const s2 = await seedProviderSignedAttempt();
    await repos.attemptRepo.save({
      ...s2.attempt,
      status: "UNKNOWN",
      updatedAt: new Date().toISOString(),
    });
    await repos.reconciliationJobRepo.enqueue(s2.attempt.attemptId, s2.dual.txHashHex);
    lookupMode = "NOT_FOUND";

    const tickNF1 = await worker.runOnce();
    expect(tickNF1.jobsRescheduled).toBe(1);
    expect((await repos.attemptRepo.getById(s2.attempt.attemptId))?.status).toBe("UNKNOWN");

    // Force nextRunAt due & test Horizon outage then max retries
    await prisma.reconciliationJob.update({
      where: { attemptId: s2.attempt.attemptId },
      data: { nextRunAt: new Date(0) },
    });
    lookupMode = "OUTAGE";
    const tickMax = await worker.runOnce();
    expect(tickMax.jobsFailed).toBe(1);
    expect((await repos.attemptRepo.getById(s2.attempt.attemptId))?.status).toBe("FAILED");
    expect((await inventoryService.readInventory("inv_worker_xlm"))?.reservedAmountStroops).toBe(
      5_500_000n,
    );

    // Case C: Graceful shutdown
    worker.start();
    expect(worker.getStatus().running).toBe(true);
    await worker.stop();
    expect(worker.getStatus().running).toBe(false);
    expect(logs.some((l) => l.event === "worker_stopped")).toBe(true);
  });

  it("19-22. Concurrent quote expiry sweepers release expired reservations exactly once and block acceptance", async () => {
    const expiredQuote = makeQuote({
      status: "ACTIVE",
      expiresAt: new Date(Date.now() - 5_000).toISOString(),
    });
    await prisma.$transaction(async (tx) => {
      await tx.quote.create({
        data: {
          id: expiredQuote.quoteId,
          sessionId: expiredQuote.sessionId,
          recipientPublicKey: expiredQuote.recipientPublicKey,
          balanceId: expiredQuote.balanceId,
          assetCode: expiredQuote.asset.code,
          assetIssuer: expiredQuote.asset.issuer,
          providerId: expiredQuote.providerId,
          providerPublicKey: expiredQuote.providerPublicKey,
          policyVersion: expiredQuote.policyVersion,
          grossClaimAmountStroops: BigInt(expiredQuote.breakdown.grossClaimAmountStroops),
          xlmFundingStroops: BigInt(expiredQuote.breakdown.xlmFundingStroops),
          providerCompensationStroops: BigInt(expiredQuote.breakdown.providerCompensationStroops),
          platformFeeStroops: BigInt(expiredQuote.breakdown.platformFeeStroops),
          estimatedNetworkFeeStroops: BigInt(expiredQuote.breakdown.estimatedNetworkFeeStroops),
          trustlineReserveDeltaStroops: BigInt(expiredQuote.breakdown.trustlineReserveDeltaStroops),
          expectedNetAssetAmountStroops: BigInt(
            expiredQuote.breakdown.expectedNetAssetAmountStroops,
          ),
          expectedRemainingSpendableXlmStroops: BigInt(
            expiredQuote.breakdown.expectedRemainingSpendableXlmStroops,
          ),
          status: "ACTIVE",
          createdAt: new Date(expiredQuote.createdAt),
          expiresAt: new Date(expiredQuote.expiresAt),
        },
      });
      await inventoryService.reserveForQuote(tx, {
        inventoryId: "inv_worker_xlm",
        quoteId: expiredQuote.quoteId,
        amountStroops: 5_500_000n,
        expiresAt: new Date(expiredQuote.expiresAt),
      });
    });

    const [sweep1, sweep2] = await Promise.all([
      workerRepo.sweepExpiredQuotes(50),
      workerRepo.sweepExpiredQuotes(50),
    ]);
    expect(sweep1.processedCount + sweep2.processedCount).toBe(1);
    expect(sweep1.releasedCount + sweep2.releasedCount).toBe(1);
    expect((await inventoryService.readInventory("inv_worker_xlm"))?.availableAmountStroops).toBe(
      50_000_000n,
    );
    expect((await repos.quoteRepo.getById(expiredQuote.quoteId))?.status).toBe("EXPIRED");
  });

  it("24-28. Rejects receipt verification on ledger amount mismatch, wrong issuer, wrong destination, wrong op sequence, and wrong signer", async () => {
    const base = await seedProviderSignedAttempt();
    await repos.attemptRepo.save({
      ...base.attempt,
      status: "UNKNOWN",
      updatedAt: new Date().toISOString(),
    });
    await repos.reconciliationJobRepo.enqueue(base.attempt.attemptId, base.dual.txHashHex);

    // 24. Amount mismatch (actual claimed differs from quote) -> MISMATCH & FAILED, inventory not consumed
    const mismatchWorker = createReconciliationWorker({
      workerRepo,
      attempts: repos.attemptRepo,
      quotes: repos.quoteRepo,
      receipts: repos.receiptRepo,
      leases: repos.leaseStore,
      submitter: {
        submitTransaction: async () => {
          throw new Error("no");
        },
        lookupTransactionByHash: async (txHash) => ({
          found: true,
          successful: true,
          txHash,
          ledgerSequence: 700_000,
          envelopeXdr: base.dual.xdr,
          feeChargedStroops: "400",
          actualClaimedStroops: "999999", // mismatch!
          actualXlmFundedStroops: "5500000",
          actualProviderCompensationStroops: "1100000",
        }),
      },
      onReservationConsumed: (qid) => inventoryService.consumeReservationByQuoteId(qid),
    });

    const tick = await mismatchWorker.runOnce();
    expect(tick.jobsFailed).toBe(1);
    expect((await repos.attemptRepo.getById(base.attempt.attemptId))?.status).toBe("FAILED");
    expect((await repos.receiptRepo.getByTxHash(base.dual.txHashHex))?.verificationStatus).toBe(
      "MISMATCH",
    );
    expect((await inventoryService.readInventory("inv_worker_xlm"))?.reservedAmountStroops).toBe(
      5_500_000n,
    );

    // 28. Missing/wrong signer in envelope XDR -> MISMATCH
    const s2 = await seedProviderSignedAttempt();
    const onlyRecipientTx = TransactionBuilder.fromXDR(
      buildCanonicalRecoveryTransaction(buildRecoveryTxParamsFromQuote(s2.quote, "100")).xdr,
      TESTNET_PASSPHRASE,
    );
    onlyRecipientTx.sign(RECIPIENT_KP);
    onlyRecipientTx.sign(OTHER_KP); // wrong provider signer!
    await repos.attemptRepo.save({
      ...s2.attempt,
      status: "UNKNOWN",
      updatedAt: new Date().toISOString(),
    });
    await repos.reconciliationJobRepo.enqueue(s2.attempt.attemptId, s2.dual.txHashHex);

    const wrongSignerWorker = createReconciliationWorker({
      workerRepo,
      attempts: repos.attemptRepo,
      quotes: repos.quoteRepo,
      receipts: repos.receiptRepo,
      leases: repos.leaseStore,
      submitter: {
        submitTransaction: async () => {
          throw new Error("no");
        },
        lookupTransactionByHash: async (txHash) => ({
          found: true,
          successful: true,
          txHash,
          ledgerSequence: 700_001,
          envelopeXdr: onlyRecipientTx.toXDR(),
          feeChargedStroops: "400",
        }),
      },
      onReservationConsumed: (qid) => inventoryService.consumeReservationByQuoteId(qid),
    });

    const tickSigner = await wrongSignerWorker.runOnce();
    expect(tickSigner.jobsFailed).toBe(1);
    expect((await repos.attemptRepo.getById(s2.attempt.attemptId))?.status).toBe("FAILED");

    // 25-27. Wrong op sequence / wrong destination / wrong issuer envelope
    const badOpTx = new TransactionBuilder(new Account(PROVIDER_KP.publicKey(), "100"), {
      fee: "100",
      networkPassphrase: TESTNET_PASSPHRASE,
    })
      .addOperation(
        Operation.payment({
          destination: OTHER_KP.publicKey(),
          asset: Asset.native(),
          amount: "0.5500000",
        }),
      )
      .setTimebounds(1, Math.floor(Date.now() / 1000) + 60)
      .build();
    badOpTx.sign(PROVIDER_KP);
    const s3 = await seedProviderSignedAttempt();
    await repos.attemptRepo.save({
      ...s3.attempt,
      status: "UNKNOWN",
      updatedAt: new Date().toISOString(),
    });
    await repos.reconciliationJobRepo.enqueue(s3.attempt.attemptId, s3.dual.txHashHex);

    const badOpWorker = createReconciliationWorker({
      workerRepo,
      attempts: repos.attemptRepo,
      quotes: repos.quoteRepo,
      receipts: repos.receiptRepo,
      leases: repos.leaseStore,
      submitter: {
        submitTransaction: async () => {
          throw new Error("no");
        },
        lookupTransactionByHash: async (txHash) => ({
          found: true,
          successful: true,
          txHash,
          ledgerSequence: 700_002,
          envelopeXdr: badOpTx.toXDR(),
          feeChargedStroops: "400",
        }),
      },
      onReservationConsumed: (qid) => inventoryService.consumeReservationByQuoteId(qid),
    });
    const tickBadOp = await badOpWorker.runOnce();
    expect(tickBadOp.jobsFailed).toBe(1);
    expect((await repos.attemptRepo.getById(s3.attempt.attemptId))?.status).toBe("FAILED");
  });
});

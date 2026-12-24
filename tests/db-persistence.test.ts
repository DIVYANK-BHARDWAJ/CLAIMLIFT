import { randomUUID } from "node:crypto";
import { Keypair } from "@stellar/stellar-sdk";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createRecoveryOrchestrator, isCoreOrchestrationError } from "@/core";
import type { StoredRecoveryAttempt, StoredRecoveryQuote } from "@/core/ports";
import { createPostgresRepositories, createPrismaClient } from "@/db";
import { transitionRecoveryAttempt, type RecoveryReceipt } from "@/domain";
import type { StellarHorizonClient } from "@/stellar";

const TEST_DATABASE_URL = process.env["TEST_DATABASE_URL"] ?? process.env["DATABASE_URL"];
const describeIfDb = TEST_DATABASE_URL ? describe : describe.skip;

const PROVIDER_KP = Keypair.random();
const RECIPIENT_KP = Keypair.random();
const ISSUER_KP = Keypair.random();
const BALANCE_ID = "00000000" + "cd".repeat(32);

function makeQuote(overrides?: Partial<StoredRecoveryQuote>): StoredRecoveryQuote {
  const now = new Date();
  const expiresAt = new Date(now.getTime() + 120_000);
  return {
    quoteId: `q_${randomUUID()}`,
    sessionId: `sess_${randomUUID()}`,
    status: "ACTIVE",
    network: "TESTNET",
    providerId: "prov_test_1",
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
    expiresAt: expiresAt.toISOString(),
    ...overrides,
  };
}

function makeAttempt(
  quote: StoredRecoveryQuote,
  overrides?: Partial<StoredRecoveryAttempt>,
): StoredRecoveryAttempt {
  const now = new Date().toISOString();
  return {
    attemptId: `att_${randomUUID()}`,
    sessionId: quote.sessionId,
    idempotencyKey: `idem_${randomUUID()}`,
    requestBodyDigest: "digest_abc123",
    network: "TESTNET",
    recipientPublicKey: quote.recipientPublicKey,
    balanceId: quote.balanceId,
    asset: quote.asset,
    status: "ACCEPTED",
    quoteId: quote.quoteId,
    txBodyHash: null,
    expectedTxHash: null,
    ledgerSequence: null,
    lastErrorCode: null,
    reconciliationAttempts: 0,
    createdAt: now,
    updatedAt: now,
    history: [
      {
        from: "CREATED",
        to: "ELIGIBILITY_CHECKED",
        reason: "Eligible",
        actor: "SYSTEM",
        timestamp: now,
      },
      {
        from: "ELIGIBILITY_CHECKED",
        to: "QUOTED",
        reason: "Quoted",
        actor: "SYSTEM",
        timestamp: now,
      },
      {
        from: "QUOTED",
        to: "ACCEPTED",
        reason: "Accepted",
        actor: "RECIPIENT",
        timestamp: now,
      },
    ],
    draftTxXdr: null,
    recipientSignedTxXdr: null,
    signedTxXdr: null,
    ...overrides,
  };
}

describeIfDb("PostgreSQL persistence & concurrency suite", () => {
  const prisma = createPrismaClient(TEST_DATABASE_URL);
  const repos = createPostgresRepositories(prisma);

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
      id: "prov_test_1",
      publicKey: PROVIDER_KP.publicKey(),
      network: "TESTNET",
      supportedAssets: [{ code: "TLIFT", issuer: ISSUER_KP.publicKey() }],
      status: "ACTIVE",
    });
  });

  it("1. verifies all 12 schema tables exist after migration", async () => {
    const tables = await prisma.$queryRaw<{ table_name: string }[]>`
      SELECT table_name
      FROM information_schema.tables
      WHERE table_schema = 'public'
        AND table_type = 'BASE TABLE'
    `;
    const names = new Set(tables.map((t) => t.table_name));
    for (const expected of [
      "providers",
      "provider_inventories",
      "claim_snapshots",
      "eligibility_results",
      "quotes",
      "attempts",
      "idempotency_records",
      "attempt_leases",
      "transaction_events",
      "receipts",
      "reconciliation_jobs",
      "audit_logs",
    ]) {
      expect(names.has(expected)).toBe(true);
    }
  });

  it("2. persists and updates quotes", async () => {
    const quote = makeQuote();
    await repos.quoteRepo.create(quote);
    const loaded = await repos.quoteRepo.getById(quote.quoteId);
    expect(loaded).toMatchObject({
      quoteId: quote.quoteId,
      status: "ACTIVE",
      recipientPublicKey: quote.recipientPublicKey,
    });
    await repos.quoteRepo.updateStatus(quote.quoteId, "ACCEPTED");
    const updated = await repos.quoteRepo.getById(quote.quoteId);
    expect(updated?.status).toBe("ACCEPTED");
  });

  it("3 & 8 & 9. persists attempts, state transitions, and transaction events atomically", async () => {
    const quote = makeQuote();
    await repos.quoteRepo.create(quote);
    const attempt = makeAttempt(quote);
    await repos.attemptRepo.create(attempt);

    const drafted = {
      ...transitionRecoveryAttempt(attempt, {
        to: "DRAFTED",
        reason: "Drafted canonical tx",
        actor: "SYSTEM",
        timestamp: new Date().toISOString(),
        txBodyHash: "a".repeat(64),
        expectedTxHash: "a".repeat(64),
      }),
      draftTxXdr: "AAAA_DRAFT",
      recipientSignedTxXdr: null,
      signedTxXdr: null,
    };
    await repos.attemptRepo.save(drafted);

    const loaded = await repos.attemptRepo.getById(attempt.attemptId);
    expect(loaded?.status).toBe("DRAFTED");
    expect(loaded?.history).toHaveLength(4);

    const events = await prisma.transactionEvent.findMany({
      where: { attemptId: attempt.attemptId },
      orderBy: { createdAt: "asc" },
    });
    expect(events).toHaveLength(4);
    expect(events[3]?.nextState).toBe("DRAFTED");
  });

  it("4. persists receipts and enforces txHash uniqueness", async () => {
    const quote = makeQuote();
    await repos.quoteRepo.create(quote);
    const attempt = makeAttempt(quote);
    await repos.attemptRepo.create(attempt);

    const txHash = "b".repeat(64);
    const receipt: RecoveryReceipt = {
      receiptId: `rcpt_${randomUUID()}`,
      network: "TESTNET",
      txHash,
      attemptId: attempt.attemptId,
      quoteId: quote.quoteId,
      balanceId: quote.balanceId,
      asset: quote.asset,
      recipientPublicKey: quote.recipientPublicKey,
      providerPublicKey: quote.providerPublicKey,
      ledgerSequence: 999999,
      verifiedAt: new Date().toISOString(),
      verificationStatus: "VERIFIED",
      actualGrossClaimedStroops: "1000000000",
      actualProviderCompensationStroops: "1100000",
      actualRecipientNetStroops: "998900000",
      actualXlmFundedStroops: "5500000",
      actualNetworkFeeStroops: "400",
      operationChecks: [
        {
          index: 0,
          operationType: "PAYMENT_XLM_TO_RECIPIENT",
          sourceAccount: quote.providerPublicKey,
          matched: true,
          detail: "Verified",
        },
      ],
    };

    await repos.receiptRepo.save(receipt);
    const fetched = await repos.receiptRepo.getByTxHash(txHash);
    expect(fetched?.receiptId).toBe(receipt.receiptId);
    expect(fetched?.actualGrossClaimedStroops).toBe("1000000000");
  });

  it("5 & 6. enforces idempotency across separate repository instances and rejects conflicts", async () => {
    const quote = makeQuote();
    await repos.quoteRepo.create(quote);
    const attempt = makeAttempt(quote);
    await repos.attemptRepo.create(attempt);

    const prisma2 = createPrismaClient(TEST_DATABASE_URL);
    const repos2 = createPostgresRepositories(prisma2);

    try {
      await repos.idempotencyStore.put({
        sessionId: attempt.sessionId,
        endpoint: "POST /api/v1/attempts",
        idempotencyKey: attempt.idempotencyKey,
        requestBodyDigest: "digest_1",
        attemptId: attempt.attemptId,
        createdAt: new Date().toISOString(),
      });

      const found = await repos2.idempotencyStore.get(
        attempt.sessionId,
        "POST /api/v1/attempts",
        attempt.idempotencyKey,
      );
      expect(found?.attemptId).toBe(attempt.attemptId);

      await expect(
        repos2.idempotencyStore.put({
          sessionId: attempt.sessionId,
          endpoint: "POST /api/v1/attempts",
          idempotencyKey: attempt.idempotencyKey,
          requestBodyDigest: "digest_DIFFERENT",
          attemptId: attempt.attemptId,
          createdAt: new Date().toISOString(),
        }),
      ).rejects.toThrow(/different request payload/i);
    } finally {
      await prisma2.$disconnect();
    }
  });

  it("7. handles concurrent idempotency creation atomically", async () => {
    const quote = makeQuote();
    await repos.quoteRepo.create(quote);
    const sessionId = quote.sessionId;
    const idemKey = `idem_concurrent_${randomUUID()}`;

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
      submitter: {
        submitTransaction: async () => ({
          outcome: "TIMEOUT",
          txHash: null,
          ledgerSequence: null,
          errorMessage: "timeout",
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
      horizonClient: {} as StellarHorizonClient,
      persistenceMode: "POSTGRESQL",
      acceptQuoteAndCreateAttemptTx: repos.acceptQuoteAndCreateAttemptTx,
    });

    const results = await Promise.allSettled([
      orchestrator.acceptQuoteAndCreateAttempt({
        sessionId,
        idempotencyKey: idemKey,
        quoteId: quote.quoteId,
        expected: {
          recipientPublicKey: quote.recipientPublicKey,
          balanceId: quote.balanceId,
          assetCode: quote.asset.code,
          assetIssuer: quote.asset.issuer,
        },
      }),
      orchestrator.acceptQuoteAndCreateAttempt({
        sessionId,
        idempotencyKey: idemKey,
        quoteId: quote.quoteId,
        expected: {
          recipientPublicKey: quote.recipientPublicKey,
          balanceId: quote.balanceId,
          assetCode: quote.asset.code,
          assetIssuer: quote.asset.issuer,
        },
      }),
    ]);

    const fulfilled = results.filter((r) => r.status === "fulfilled");
    expect(fulfilled.length).toBeGreaterThanOrEqual(1);
    const attemptIds = new Set(
      fulfilled.map((r) => (r as PromiseFulfilledResult<StoredRecoveryAttempt>).value.attemptId),
    );
    expect(attemptIds.size).toBe(1);
  });

  it("10 & 11. reserves provider inventory atomically under concurrency", async () => {
    const inv = await repos.providerInventoryRepo.upsert({
      id: "inv_xlm_1",
      providerId: "prov_test_1",
      network: "TESTNET",
      assetCode: "XLM",
      assetIssuer: null,
      availableAmountStroops: "11000000", // enough for exactly 2 x 5.5M reservations
      minClaimAmountStroops: "10000000",
      maxClaimAmountStroops: "100000000000",
    });

    const outcomes = await Promise.all(
      Array.from({ length: 5 }, (_, i) =>
        repos.providerInventoryRepo.reserve(inv.id, "5500000", `worker_${i}`, 30_000),
      ),
    );

    const successes = outcomes.filter(Boolean).length;
    expect(successes).toBe(2);

    const updated = await repos.providerInventoryRepo.getById(inv.id);
    expect(updated?.availableAmountStroops).toBe(0n);
    expect(updated?.reservedAmountStroops).toBe(11_000_000n);
  });

  it("12, 13 & 14. enforces lease acquisition, conflict, and expiry reacquisition", async () => {
    const quote = makeQuote();
    await repos.quoteRepo.create(quote);
    const attempt = makeAttempt(quote);
    await repos.attemptRepo.create(attempt);

    expect(await repos.leaseStore.acquire(attempt.attemptId, "owner_A", 10_000)).toBe(true);
    expect(await repos.leaseStore.acquire(attempt.attemptId, "owner_B", 10_000)).toBe(false);

    // Expire lease in DB and verify owner_B can reacquire.
    await prisma.attemptLease.update({
      where: { attemptId: attempt.attemptId },
      data: { expiresAt: new Date(Date.now() - 1000) },
    });
    expect(await repos.leaseStore.acquire(attempt.attemptId, "owner_B", 10_000)).toBe(true);

    await repos.leaseStore.release(attempt.attemptId, "owner_B");
    expect(await repos.leaseStore.acquire(attempt.attemptId, "owner_A", 10_000)).toBe(true);
  });

  it("15. persists and updates reconciliation jobs", async () => {
    const quote = makeQuote();
    await repos.quoteRepo.create(quote);
    const attempt = makeAttempt(quote, { expectedTxHash: "c".repeat(64), status: "UNKNOWN" });
    await repos.attemptRepo.create(attempt);

    const job = await repos.reconciliationJobRepo.enqueue(attempt.attemptId, "c".repeat(64));
    expect(job.status).toBe("PENDING");

    await repos.reconciliationJobRepo.markRetry(
      attempt.attemptId,
      new Date(Date.now() + 5000),
      "HORIZON_404",
    );
    const retried = await repos.reconciliationJobRepo.getByAttemptId(attempt.attemptId);
    expect(retried?.attemptCount).toBe(1);
    expect(retried?.lastError).toBe("HORIZON_404");

    await repos.reconciliationJobRepo.markCompleted(attempt.attemptId);
    const done = await repos.reconciliationJobRepo.getByAttemptId(attempt.attemptId);
    expect(done?.status).toBe("COMPLETED");
  });

  it("16. survives simulated process restart with SUBMITTED and UNKNOWN attempts intact", async () => {
    const quote = makeQuote();
    await repos.quoteRepo.create(quote);
    const attempt = makeAttempt(quote, {
      status: "UNKNOWN",
      expectedTxHash: "d".repeat(64),
      txBodyHash: "d".repeat(64),
    });
    await repos.attemptRepo.create(attempt);

    // Simulate a brand-new server process with a fresh PrismaClient & repository instances.
    const freshPrisma = createPrismaClient(TEST_DATABASE_URL);
    const freshRepos = createPostgresRepositories(freshPrisma);
    try {
      const recovered = await freshRepos.attemptRepo.getById(attempt.attemptId);
      expect(recovered?.status).toBe("UNKNOWN");
      expect(recovered?.expectedTxHash).toBe("d".repeat(64));
    } finally {
      await freshPrisma.$disconnect();
    }
  });

  it("17. rejects database constraint violations safely without leaking raw SQL", async () => {
    const quote = makeQuote();
    await repos.quoteRepo.create(quote);
    const attempt = makeAttempt(quote);
    await repos.attemptRepo.create(attempt);

    // Duplicate attempt for the same quoteId violates @unique(quoteId).
    const duplicate = makeAttempt(quote);
    try {
      await repos.attemptRepo.create(duplicate);
      expect.unreachable("Should have thrown on duplicate quoteId");
    } catch (error) {
      expect(isCoreOrchestrationError(error)).toBe(true);
      if (isCoreOrchestrationError(error)) {
        expect(error.message).not.toMatch(/SELECT|INSERT|prisma|postgres/i);
      }
    }
  });

  it("18. stores no Stellar secret keys in persisted tables", async () => {
    const quote = makeQuote();
    await repos.quoteRepo.create(quote);
    const attempt = makeAttempt(quote);
    await repos.attemptRepo.create(attempt);
    await repos.auditLogRepo.record({
      actorType: "SYSTEM",
      action: "TEST_AUDIT",
      resourceType: "ATTEMPT",
      resourceId: attempt.attemptId,
      safeMetadata: { note: "no secrets" },
    });

    const allAttempts = await prisma.attempt.findMany();
    const allQuotes = await prisma.quote.findMany();
    const allAudits = await prisma.auditLog.findMany();
    const serialized = JSON.stringify({ allAttempts, allQuotes, allAudits }, (_k, v) =>
      typeof v === "bigint" ? v.toString() : v,
    );

    // Stellar Ed25519 secret keys always start with S and are 56 base32 chars.
    expect(serialized).not.toMatch(/\bS[A-Z2-7]{55}\b/);
  });
});

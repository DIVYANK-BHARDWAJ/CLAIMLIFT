import { randomUUID } from "node:crypto";
import { Keypair } from "@stellar/stellar-sdk";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  createPostgresRepositories,
  createPostgresWorkerRepository,
  createPrismaClient,
} from "@/db";
import type { StoredRecoveryAttempt, StoredRecoveryQuote } from "@/core/ports";

const TEST_DATABASE_URL = process.env["TEST_DATABASE_URL"] ?? process.env["DATABASE_URL"];
const describeIfDb = TEST_DATABASE_URL ? describe : describe.skip;

const PROVIDER_KP = Keypair.random();
const RECIPIENT_KP = Keypair.random();
const ISSUER_KP = Keypair.random();

function makeQuote(sessionId: string): StoredRecoveryQuote {
  const now = new Date();
  return {
    quoteId: `q_pg_${randomUUID()}`,
    sessionId,
    status: "ACTIVE",
    network: "TESTNET",
    providerId: "prov_pg_test",
    providerPublicKey: PROVIDER_KP.publicKey(),
    recipientPublicKey: RECIPIENT_KP.publicKey(),
    balanceId: "00000000" + "ab".repeat(32),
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
  };
}

function makeAttempt(quote: StoredRecoveryQuote, idx: number): StoredRecoveryAttempt {
  const ts = new Date(Date.now() + idx * 1000).toISOString();
  return {
    attemptId: `att_pg_${String(idx).padStart(3, "0")}_${randomUUID().slice(0, 8)}`,
    sessionId: quote.sessionId,
    quoteId: quote.quoteId,
    recipientPublicKey: quote.recipientPublicKey,
    balanceId: quote.balanceId,
    asset: quote.asset,
    network: "TESTNET",
    status: "ACCEPTED",
    idempotencyKey: `idem_pg_${idx}_${randomUUID()}`,
    requestBodyDigest: `dig_${idx}`,
    txBodyHash: null,
    expectedTxHash: null,
    ledgerSequence: null,
    lastErrorCode: null,
    reconciliationAttempts: 0,
    draftTxXdr: null,
    recipientSignedTxXdr: null,
    signedTxXdr: null,
    createdAt: ts,
    updatedAt: ts,
    history: [
      {
        from: null,
        to: "ACCEPTED",
        timestamp: ts,
        actor: "RECIPIENT",
        reason: "Pagination test",
      },
    ],
  };
}

describeIfDb("Pagination, Summary Stats & Automated DB Maintenance", () => {
  const prisma = createPrismaClient(TEST_DATABASE_URL);
  const runId = `pgmaint_${Date.now()}`;

  beforeAll(async () => {
    await prisma.$connect();
  });

  afterAll(async () => {
    await prisma.transactionEvent.deleteMany({
      where: { attempt: { sessionId: { startsWith: runId } } },
    });
    await prisma.attempt.deleteMany({ where: { sessionId: { startsWith: runId } } });
    await prisma.quote.deleteMany({ where: { sessionId: { startsWith: runId } } });
    await prisma.rateLimitBucket.deleteMany({ where: { bucketKey: { startsWith: runId } } });
    await prisma.authChallenge.deleteMany({ where: { id: { startsWith: runId } } });
    await prisma.authSession.deleteMany({ where: { id: { startsWith: runId } } });
    await prisma.provider.deleteMany({ where: { id: "prov_pg_test" } });
    await prisma.$disconnect();
  });

  beforeEach(async () => {
    await prisma.transactionEvent.deleteMany({
      where: { attempt: { sessionId: { startsWith: runId } } },
    });
    await prisma.attempt.deleteMany({ where: { sessionId: { startsWith: runId } } });
    await prisma.quote.deleteMany({ where: { sessionId: { startsWith: runId } } });
    await prisma.rateLimitBucket.deleteMany({ where: { bucketKey: { startsWith: runId } } });
    await prisma.authChallenge.deleteMany({ where: { id: { startsWith: runId } } });
    await prisma.authSession.deleteMany({ where: { id: { startsWith: runId } } });
    await prisma.provider.upsert({
      where: { id: "prov_pg_test" },
      create: {
        id: "prov_pg_test",
        publicKey: PROVIDER_KP.publicKey(),
        network: "TESTNET",
        supportedAssets: [{ code: "TLIFT", issuer: ISSUER_KP.publicKey() }],
        status: "ACTIVE",
      },
      update: {},
    });
  });

  it("paginates recipient attempts deterministically with cursor and computes summary stats", async () => {
    const repos = createPostgresRepositories(prisma);
    const sessionId = `${runId}_sess`;

    for (let i = 0; i < 7; i++) {
      const q = makeQuote(sessionId);
      await repos.quoteRepo.create(q);
      await repos.attemptRepo.create(makeAttempt(q, i));
    }

    const page1 = await repos.attemptRepo.listByRecipientPage!(RECIPIENT_KP.publicKey(), {
      sessionId,
      limit: 3,
    });
    expect(page1.items.length).toBe(3);
    expect(page1.hasMore).toBe(true);
    expect(page1.nextCursor).toBeTruthy();

    const page2 = await repos.attemptRepo.listByRecipientPage!(RECIPIENT_KP.publicKey(), {
      sessionId,
      cursor: page1.nextCursor!,
      limit: 3,
    });
    expect(page2.items.length).toBe(3);
    expect(page2.hasMore).toBe(true);

    const page3 = await repos.attemptRepo.listByRecipientPage!(RECIPIENT_KP.publicKey(), {
      sessionId,
      cursor: page2.nextCursor!,
      limit: 3,
    });
    expect(page3.items.length).toBe(1);
    expect(page3.hasMore).toBe(false);
    expect(page3.nextCursor).toBeNull();

    const allIds = [...page1.items, ...page2.items, ...page3.items].map((a) => a.attemptId);
    expect(new Set(allIds).size).toBe(7);

    const stats = await repos.attemptRepo.getSummaryStats!();
    expect(stats.totalAttempts).toBeGreaterThanOrEqual(7);
    expect(stats.statusCounts["ACCEPTED"]).toBeGreaterThanOrEqual(7);
  });

  it("cleans up expired ephemeral records without touching active records, quotes, or attempts", async () => {
    const workerRepo = createPostgresWorkerRepository(prisma);
    const repos = createPostgresRepositories(prisma);
    const now = new Date();
    const twoHoursAgo = new Date(now.getTime() - 2 * 3_600_000);
    const twoDaysAgo = new Date(now.getTime() - 2 * 86_400_000);
    const future = new Date(now.getTime() + 3_600_000);

    // Expired vs active ephemeral records
    await prisma.rateLimitBucket.createMany({
      data: [
        { bucketKey: `${runId}_rl_exp`, count: 5, resetAt: twoHoursAgo },
        { bucketKey: `${runId}_rl_act`, count: 1, resetAt: future },
      ],
    });
    await prisma.authChallenge.createMany({
      data: [
        {
          id: `${runId}_ch_exp`,
          nonce: `${runId}_n_exp`,
          publicKey: RECIPIENT_KP.publicKey(),
          domain: "claimlift.testnet.local",
          purpose: "AUTH",
          challengeMessage: "exp",
          issuedAt: twoDaysAgo,
          expiresAt: twoHoursAgo,
        },
        {
          id: `${runId}_ch_act`,
          nonce: `${runId}_n_act`,
          publicKey: RECIPIENT_KP.publicKey(),
          domain: "claimlift.testnet.local",
          purpose: "AUTH",
          challengeMessage: "act",
          issuedAt: now,
          expiresAt: future,
        },
      ],
    });
    await prisma.authSession.createMany({
      data: [
        {
          id: `${runId}_s_exp`,
          tokenHash: `${runId}_th_exp`,
          publicKey: RECIPIENT_KP.publicKey(),
          actorType: "RECIPIENT",
          expiresAt: twoDaysAgo,
        },
        {
          id: `${runId}_s_act`,
          tokenHash: `${runId}_th_act`,
          publicKey: RECIPIENT_KP.publicKey(),
          actorType: "RECIPIENT",
          expiresAt: future,
        },
      ],
    });

    // Protected quote & attempt
    const q = makeQuote(`${runId}_keep`);
    await repos.quoteRepo.create(q);
    await repos.attemptRepo.create(makeAttempt(q, 1));

    const cleaned = await workerRepo.cleanupExpiredOperationalRecords(50, now);
    expect(cleaned.rateLimitBuckets).toBeGreaterThanOrEqual(1);
    expect(cleaned.authChallenges).toBeGreaterThanOrEqual(1);
    expect(cleaned.authSessions).toBeGreaterThanOrEqual(1);

    // Active ephemeral records & protected quote/attempt remain intact
    expect(
      await prisma.rateLimitBucket.findUnique({ where: { bucketKey: `${runId}_rl_act` } }),
    ).not.toBeNull();
    expect(
      await prisma.authChallenge.findUnique({ where: { id: `${runId}_ch_act` } }),
    ).not.toBeNull();
    expect(
      await prisma.authSession.findUnique({ where: { id: `${runId}_s_act` } }),
    ).not.toBeNull();
    expect(await prisma.quote.findUnique({ where: { id: q.quoteId } })).not.toBeNull();
  });
});

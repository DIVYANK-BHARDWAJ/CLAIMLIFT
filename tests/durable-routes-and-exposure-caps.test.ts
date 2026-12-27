import { randomUUID } from "node:crypto";
import { Account, Asset, Keypair, Memo, Networks, Operation, TransactionBuilder } from "@stellar/stellar-sdk";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { reconcileSelfRecoveryAttemptByHash } from "@/core/reconciliation";
import {
  createPostgresProviderInventoryService,
  createPostgresRepositories,
  createPrismaClient,
} from "@/db";
import { verifySelfRecoveryTransaction } from "@/stellar";

const TEST_DATABASE_URL = process.env["TEST_DATABASE_URL"] ?? process.env["DATABASE_URL"];
const describeIfDb = TEST_DATABASE_URL ? describe : describe.skip;

describe("Phase 4: Self-Recovery Transaction Integrity", () => {
  it("rejects non-MemoNone, changeTrust limit 0, wrong sequence, and excessive fee", () => {
    const rcpt = Keypair.random();
    const issuer = Keypair.random().publicKey();
    const balanceId = "00000000" + "ab".repeat(32);

    // Non-MemoNone rejected
    const txMemo = new TransactionBuilder(new Account(rcpt.publicKey(), "100"), {
      fee: "100",
      networkPassphrase: Networks.TESTNET,
    })
      .addMemo(Memo.text("unexpected"))
      .addOperation(
        Operation.claimClaimableBalance({ balanceId, source: rcpt.publicKey() }),
      )
      .setTimeout(60)
      .build();
    txMemo.sign(rcpt);
    expect(() =>
      verifySelfRecoveryTransaction(txMemo.toXDR(), {
        recipientPublicKey: rcpt.publicKey(),
        balanceId,
        assetCode: "XLM",
        assetIssuer: null,
        isNativeAsset: true,
      }),
    ).toThrow(/MemoNone/i);

    // changeTrust limit "0" rejected
    const txZeroLimit = new TransactionBuilder(new Account(rcpt.publicKey(), "100"), {
      fee: "200",
      networkPassphrase: Networks.TESTNET,
    })
      .addOperation(
        Operation.changeTrust({
          asset: new Asset("USDC", issuer),
          limit: "0",
          source: rcpt.publicKey(),
        }),
      )
      .addOperation(
        Operation.claimClaimableBalance({ balanceId, source: rcpt.publicKey() }),
      )
      .setTimeout(60)
      .build();
    txZeroLimit.sign(rcpt);
    expect(() =>
      verifySelfRecoveryTransaction(txZeroLimit.toXDR(), {
        recipientPublicKey: rcpt.publicKey(),
        balanceId,
        assetCode: "USDC",
        assetIssuer: issuer,
        isNativeAsset: false,
      }),
    ).toThrow(/zero/i);

    // Fee exceeding maxFeeStroops & wrong sequence rejected
    const txValid = new TransactionBuilder(new Account(rcpt.publicKey(), "100"), {
      fee: "500",
      networkPassphrase: Networks.TESTNET,
    })
      .addOperation(
        Operation.claimClaimableBalance({ balanceId, source: rcpt.publicKey() }),
      )
      .setTimeout(60)
      .build();
    txValid.sign(rcpt);
    expect(() =>
      verifySelfRecoveryTransaction(txValid.toXDR(), {
        recipientPublicKey: rcpt.publicKey(),
        balanceId,
        assetCode: "XLM",
        assetIssuer: null,
        isNativeAsset: true,
        maxFeeStroops: "200",
      }),
    ).toThrow(/fee/i);
    expect(() =>
      verifySelfRecoveryTransaction(txValid.toXDR(), {
        recipientPublicKey: rcpt.publicKey(),
        balanceId,
        assetCode: "XLM",
        assetIssuer: null,
        isNativeAsset: true,
        expectedSequence: "999",
      }),
    ).toThrow(/sequence/i);
  });
});

describeIfDb("Phase 6-7: Atomic Exposure Caps & Durable Route A/B Reconciliation", () => {
  const prisma = createPrismaClient(TEST_DATABASE_URL);
  const runId = `exp_${Date.now()}`;
  const providerKp = Keypair.random();
  const issuerKp = Keypair.random();
  const providerId = `prov_${runId}`;
  const invId = `inv_${runId}`;
  const assetId = `TESTNET:USDX:${issuerKp.publicKey()}`;
  const supportId = `pas_${runId}`;

  beforeAll(async () => {
    await prisma.$connect();
  });

  afterAll(async () => {
    await prisma.receipt.deleteMany({ where: { attempt: { sessionId: { startsWith: runId } } } });
    await prisma.reconciliationJob.deleteMany({
      where: { attempt: { sessionId: { startsWith: runId } } },
    });
    await prisma.transactionEvent.deleteMany({
      where: { attempt: { sessionId: { startsWith: runId } } },
    });
    await prisma.attempt.deleteMany({ where: { sessionId: { startsWith: runId } } });
    await prisma.inventoryReservation.deleteMany({ where: { inventoryId: invId } });
    await prisma.quote.deleteMany({ where: { sessionId: { startsWith: runId } } });
    await prisma.providerAssetSupport.deleteMany({ where: { id: supportId } });
    await prisma.assetRegistry.deleteMany({ where: { id: assetId } });
    await prisma.providerInventory.deleteMany({ where: { id: invId } });
    await prisma.provider.deleteMany({ where: { id: providerId } });
    await prisma.$disconnect();
  });

  beforeEach(async () => {
    await prisma.receipt.deleteMany({ where: { attempt: { sessionId: { startsWith: runId } } } });
    await prisma.reconciliationJob.deleteMany({
      where: { attempt: { sessionId: { startsWith: runId } } },
    });
    await prisma.transactionEvent.deleteMany({
      where: { attempt: { sessionId: { startsWith: runId } } },
    });
    await prisma.attempt.deleteMany({ where: { sessionId: { startsWith: runId } } });
    await prisma.inventoryReservation.deleteMany({ where: { inventoryId: invId } });
    await prisma.quote.deleteMany({ where: { sessionId: { startsWith: runId } } });
    await prisma.providerAssetSupport.deleteMany({ where: { id: supportId } });
    await prisma.assetRegistry.deleteMany({ where: { id: assetId } });
    await prisma.providerInventory.deleteMany({ where: { id: invId } });
    await prisma.provider.deleteMany({ where: { id: providerId } });

    await prisma.provider.create({
      data: {
        id: providerId,
        publicKey: providerKp.publicKey(),
        network: "TESTNET",
        supportedAssets: [],
        status: "ACTIVE",
      },
    });
    await prisma.providerInventory.create({
      data: {
        id: invId,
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
    await prisma.assetRegistry.create({
      data: {
        id: assetId,
        network: "TESTNET",
        assetType: "credit_alphanum4",
        assetCode: "USDX",
        assetIssuer: issuerKp.publicKey(),
        verificationStatus: "VERIFIED",
        riskClassification: "LOW",
        supportStatus: "SUPPORTED_WITH_LIMITATIONS",
      },
    });
    await prisma.providerAssetSupport.create({
      data: {
        id: supportId,
        providerId,
        assetId,
        compensationMode: "FIXED_STROOPS",
        minCompensationStroops: 1_100_000n,
        maxExposureStroops: 500_000_000n,
        maxSingleFundingStroops: 100_000_000n,
        dailyFundingCapStroops: 100_000_000n, // 10 XLM daily cap
        dailyFundedStroops: 0n,
        activeExposureStroops: 0n,
        trustlineStatus: "VERIFIED",
        trustlineAuthorized: true,
        enabled: true,
      },
    });
  });

  async function seedQuoteRow(quoteId: string, xlmFunding: bigint) {
    await prisma.quote.create({
      data: {
        id: quoteId,
        sessionId: `${runId}_sess`,
        recipientPublicKey: Keypair.random().publicKey(),
        balanceId: "00000000" + randomUUID().replace(/-/g, "").padEnd(64, "a").slice(0, 64),
        assetCode: "USDX",
        assetIssuer: issuerKp.publicKey(),
        providerId,
        providerPublicKey: providerKp.publicKey(),
        policyVersion: "claimlift-policy-v2.0.0",
        network: "TESTNET",
        fundingMechanism: "OUTRIGHT_XLM_TRANSFER",
        grossClaimAmountStroops: 1_000_000_000n,
        xlmFundingStroops: xlmFunding,
        providerCompensationStroops: 1_100_000n,
        platformFeeStroops: 0n,
        estimatedNetworkFeeStroops: 400n,
        trustlineReserveDeltaStroops: 5_000_000n,
        expectedNetAssetAmountStroops: 998_900_000n,
        expectedRemainingSpendableXlmStroops: 499_600n,
        status: "ACTIVE",
        expiresAt: new Date(Date.now() + 120_000),
      },
    });
  }

  it("allows at most one 6 XLM reservation against a 10 XLM daily cap under concurrency", async () => {
    const invSvc = createPostgresProviderInventoryService(prisma);
    const q1 = `q_6a_${randomUUID()}`;
    const q2 = `q_6b_${randomUUID()}`;
    await Promise.all([seedQuoteRow(q1, 60_000_000n), seedQuoteRow(q2, 60_000_000n)]);

    const results = await Promise.allSettled([
      prisma.$transaction((tx) =>
        invSvc.reserveForQuote(tx, {
          inventoryId: invId,
          assetSupportId: supportId,
          quoteId: q1,
          amountStroops: 60_000_000n,
          expiresAt: new Date(Date.now() + 120_000),
        }),
      ),
      prisma.$transaction((tx) =>
        invSvc.reserveForQuote(tx, {
          inventoryId: invId,
          assetSupportId: supportId,
          quoteId: q2,
          amountStroops: 60_000_000n,
          expiresAt: new Date(Date.now() + 120_000),
        }),
      ),
    ]);

    const ok = results.filter((r) => r.status === "fulfilled").length;
    const fail = results.filter((r) => r.status === "rejected").length;
    expect(ok).toBe(1);
    expect(fail).toBe(1);

    const sup = await prisma.providerAssetSupport.findUniqueOrThrow({ where: { id: supportId } });
    expect(sup.dailyFundedStroops).toBe(60_000_000n);
    expect(sup.activeExposureStroops).toBe(60_000_000n);
  });

  it("enforces daily cap across 50 concurrent 0.55 XLM reservations and updates exposure on release/consume", async () => {
    const invSvc = createPostgresProviderInventoryService(prisma);
    const quoteIds = Array.from({ length: 50 }, (_, i) => `q_50_${i}_${randomUUID()}`);
    await Promise.all(quoteIds.map((id) => seedQuoteRow(id, 5_500_000n)));

    const settled = await Promise.allSettled(
      quoteIds.map((quoteId) =>
        prisma.$transaction((tx) =>
          invSvc.reserveForQuote(tx, {
            inventoryId: invId,
            assetSupportId: supportId,
            quoteId,
            amountStroops: 5_500_000n,
            expiresAt: new Date(Date.now() + 120_000),
          }),
        ),
      ),
    );

    const okIndices = settled
      .map((r, i) => (r.status === "fulfilled" ? i : -1))
      .filter((i) => i >= 0);

    // 10 XLM / 0.55 XLM = max 18 reservations
    expect(okIndices.length).toBeLessThanOrEqual(18);
    expect(okIndices.length).toBeGreaterThan(0);

    const supAfterReserve = await prisma.providerAssetSupport.findUniqueOrThrow({
      where: { id: supportId },
    });
    expect(supAfterReserve.dailyFundedStroops).toBeLessThanOrEqual(100_000_000n);
    expect(supAfterReserve.activeExposureStroops).toBe(BigInt(okIndices.length) * 5_500_000n);

    // Consume first, release second
    const qConsume = quoteIds[okIndices[0]!]!;
    const qRelease = quoteIds[okIndices[1]!]!;
    expect(await invSvc.consumeReservationByQuoteId(qConsume)).toBe(true);
    expect(await invSvc.releaseReservationByQuoteId(qRelease, "TEST_RELEASE")).toBe(true);

    const supAfter = await prisma.providerAssetSupport.findUniqueOrThrow({ where: { id: supportId } });
    expect(supAfter.activeExposureStroops).toBe(BigInt(okIndices.length - 2) * 5_500_000n);
    // Consumed keeps dailyFundedStroops, released decrements dailyFundedStroops by 1 unit
    expect(supAfter.dailyFundedStroops).toBe(BigInt(okIndices.length - 1) * 5_500_000n);
  });

  it("reconciles UNKNOWN Route A (DIRECT_CLAIM) attempt to CONFIRMED and persists zero-fee Receipt", async () => {
    const repos = createPostgresRepositories(prisma);
    const rcptKp = Keypair.random();
    const balanceId = "00000000" + "ab".repeat(32);

    const tx = new TransactionBuilder(new Account(rcptKp.publicKey(), "100"), {
      fee: "100",
      networkPassphrase: Networks.TESTNET,
    })
      .addOperation(Operation.claimClaimableBalance({ balanceId, source: rcptKp.publicKey() }))
      .setTimeout(60)
      .build();
    tx.sign(rcptKp);
    const txHash = Buffer.from(tx.hash()).toString("hex");
    const envelopeXdr = tx.toXDR();

    const attemptId = `att_self_${randomUUID()}`;
    const nowIso = new Date().toISOString();
    await repos.attemptRepo.create({
      attemptId,
      sessionId: `${runId}_self`,
      quoteId: null,
      recoveryRoute: "DIRECT_CLAIM",
      recipientPublicKey: rcptKp.publicKey(),
      balanceId,
      asset: { code: "XLM", issuer: "" },
      network: "TESTNET",
      status: "UNKNOWN",
      idempotencyKey: `idem_self_${randomUUID()}`,
      requestBodyDigest: txHash,
      txBodyHash: txHash,
      expectedTxHash: txHash,
      ledgerSequence: null,
      lastErrorCode: "SUBMISSION_TIMEOUT",
      reconciliationAttempts: 0,
      draftTxXdr: envelopeXdr,
      recipientSignedTxXdr: envelopeXdr,
      signedTxXdr: envelopeXdr,
      createdAt: nowIso,
      updatedAt: nowIso,
      history: [
        {
          from: null,
          to: "UNKNOWN",
          timestamp: nowIso,
          actor: "SYSTEM",
          reason: "Timeout test",
        },
      ],
    });

    const loaded = await repos.attemptRepo.getById(attemptId);
    expect(loaded).not.toBeNull();

    const res = await reconcileSelfRecoveryAttemptByHash({
      attempt: loaded!,
      recoveryRoute: "DIRECT_CLAIM",
      submitter: {
        submitTransaction: async () => ({
          outcome: "TIMEOUT",
          txHash: null,
          ledgerSequence: null,
          errorMessage: null,
        }),
        lookupTransactionByHash: async () => ({
          found: true,
          successful: true,
          txHash,
          ledgerSequence: 6457000,
          envelopeXdr,
          feeChargedStroops: "100",
        }),
      },
      attempts: repos.attemptRepo,
      receipts: repos.receiptRepo,
      now: () => new Date().toISOString(),
    });

    expect(res.attempt.status).toBe("CONFIRMED");
    expect(res.receipt).not.toBeNull();
    expect(res.receipt?.recoveryRoute).toBe("DIRECT_CLAIM");
    expect(res.receipt?.actualProviderCompensationStroops).toBe("0");
    expect(res.receipt?.actualXlmFundedStroops).toBe("0");
    expect(res.receipt?.actualNetworkFeeStroops).toBe("100");
  });

  it("does not decrement today's dailyFundedStroops when releasing a previous UTC day's reservation", async () => {
    const invSvc = createPostgresProviderInventoryService(prisma);
    const qYesterday = `q_yest_${randomUUID()}`;
    const qToday = `q_today_${randomUUID()}`;
    await Promise.all([seedQuoteRow(qYesterday, 10_000_000n), seedQuoteRow(qToday, 10_000_000n)]);

    // Reserve yesterday's quote, then backdate its createdAt to yesterday UTC
    await prisma.$transaction((tx) =>
      invSvc.reserveForQuote(tx, {
        inventoryId: invId,
        assetSupportId: supportId,
        quoteId: qYesterday,
        amountStroops: 10_000_000n,
        expiresAt: new Date(Date.now() + 120_000),
      }),
    );
    const yesterday = new Date(Date.now() - 86_400_000);
    await prisma.$executeRaw`
      UPDATE "inventory_reservations"
      SET "created_at" = ${yesterday}::timestamptz
      WHERE "quote_id" = ${qYesterday}
    `;

    // Reserve today's quote (dailyFundedStroops = 20_000_000n because dailyWindowStartAt is today; simulate rollover by setting dailyWindowStartAt to yesterday first)
    await prisma.providerAssetSupport.update({
      where: { id: supportId },
      data: { dailyWindowStartAt: yesterday, dailyFundedStroops: 10_000_000n },
    });

    await prisma.$transaction((tx) =>
      invSvc.reserveForQuote(tx, {
        inventoryId: invId,
        assetSupportId: supportId,
        quoteId: qToday,
        amountStroops: 10_000_000n,
        expiresAt: new Date(Date.now() + 120_000),
      }),
    );

    const beforeRelease = await prisma.providerAssetSupport.findUniqueOrThrow({
      where: { id: supportId },
    });
    expect(beforeRelease.dailyFundedStroops).toBe(10_000_000n);
    expect(beforeRelease.activeExposureStroops).toBe(20_000_000n);

    // Release yesterday's reservation today: activeExposure drops to 10M, but today's dailyFundedStroops stays 10M!
    expect(await invSvc.releaseReservationByQuoteId(qYesterday, "YESTERDAY_EXPIRED")).toBe(true);

    const afterRelease = await prisma.providerAssetSupport.findUniqueOrThrow({
      where: { id: supportId },
    });
    expect(afterRelease.activeExposureStroops).toBe(10_000_000n);
    expect(afterRelease.dailyFundedStroops).toBe(10_000_000n);
  });

  it("discovers and enqueues orphaned SUBMITTED attempts without an existing ReconciliationJob", async () => {
    const { createPostgresWorkerRepository } = await import("@/db");
    const repos = createPostgresRepositories(prisma);
    const workerRepo = createPostgresWorkerRepository(prisma);
    const rcptKp = Keypair.random();
    const attemptId = `att_orphan_${randomUUID()}`;
    const txHash = `${randomUUID().replace(/-/g, "")}${randomUUID().replace(/-/g, "")}`;
    const staleDate = new Date(Date.now() - 120_000);

    await repos.attemptRepo.create({
      attemptId,
      sessionId: `${runId}_self`,
      quoteId: null,
      recoveryRoute: "DIRECT_CLAIM",
      recipientPublicKey: rcptKp.publicKey(),
      balanceId: "00000000" + "cd".repeat(32),
      asset: { code: "XLM", issuer: "" },
      network: "TESTNET",
      status: "SUBMITTED",
      idempotencyKey: `idem_orphan_${randomUUID()}`,
      requestBodyDigest: txHash,
      txBodyHash: txHash,
      expectedTxHash: txHash,
      ledgerSequence: null,
      lastErrorCode: null,
      reconciliationAttempts: 0,
      draftTxXdr: null,
      recipientSignedTxXdr: null,
      signedTxXdr: null,
      createdAt: staleDate.toISOString(),
      updatedAt: staleDate.toISOString(),
      history: [],
    });

    await prisma.$executeRaw`
      UPDATE "attempts" SET "updated_at" = ${staleDate}::timestamptz WHERE "id" = ${attemptId}
    `;

    const enqueuedCount = await workerRepo.enqueueOrphanedSubmittedAttempts(30_000, 10, new Date());
    expect(enqueuedCount).toBeGreaterThanOrEqual(1);

    const job = await prisma.reconciliationJob.findUnique({ where: { attemptId } });
    expect(job).not.toBeNull();
    expect(job?.status).toBe("PENDING");
    expect(job?.expectedTxHash).toBe(txHash);
  });
});

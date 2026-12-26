/**
 * CLAIMLIFT 2.0 — 100-Concurrent-User Load & Bottleneck Suite (TEST-ONLY)
 *
 * Strictly uses an isolated PostgreSQL database (DATABASE_URL) and Stellar Testnet only.
 * Never submits 100 real Stellar transactions or prints secrets/tokens.
 */
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { monitorEventLoopDelay } from "node:perf_hooks";
import { Keypair } from "@stellar/stellar-sdk";
import {
  createQuoteService,
  createReconciliationWorker,
  createRecoveryOrchestrator,
  createStructuredLogger,
} from "@/core";
import type {
  HorizonSubmissionOutcome,
  LedgerTransactionLookupResult,
  StellarSubmitterPort,
} from "@/core/ports";
import {
  createPostgresProviderCatalog,
  createPostgresProviderInventoryService,
  createPostgresRepositories,
  createPostgresWorkerRepository,
  createPrismaClient,
} from "@/db";
import type { ClaimSnapshot } from "@/domain";
import {
  buildCanonicalRecoveryTransaction,
  buildRecoveryTxParamsFromQuote,
  createTestnetHorizonClient,
  TESTNET_PASSPHRASE,
  verifyCanonicalRecoveryTransaction,
} from "@/stellar";

interface EndpointStats {
  count: number;
  latencies: number[];
  statuses: Record<number, number>;
  errorCodes: Record<string, number>;
  rateLimited429: number;
  timeouts: number;
  errors: number;
}

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length));
  return Number(sorted[idx]!.toFixed(2));
}

function summarizeStats(map: Map<string, EndpointStats>) {
  const out: Record<string, unknown> = {};
  let totalReq = 0;
  let total429 = 0;
  let totalErr = 0;
  let totalTimeouts = 0;
  const allLatencies: number[] = [];

  for (const [ep, st] of map.entries()) {
    const sorted = [...st.latencies].sort((a, b) => a - b);
    totalReq += st.count;
    total429 += st.rateLimited429;
    totalErr += st.errors;
    totalTimeouts += st.timeouts;
    allLatencies.push(...sorted);

    out[ep] = {
      requests: st.count,
      p50Ms: percentile(sorted, 50),
      p90Ms: percentile(sorted, 90),
      p95Ms: percentile(sorted, 95),
      p99Ms: percentile(sorted, 99),
      maxMs: sorted.length ? Number(sorted[sorted.length - 1]!.toFixed(2)) : 0,
      errors: st.errors,
      rateLimited429: st.rateLimited429,
      timeouts: st.timeouts,
      statuses: st.statuses,
      errorCodes: st.errorCodes,
    };
  }

  allLatencies.sort((a, b) => a - b);
  return {
    totalRequests: totalReq,
    totalErrors: totalErr,
    total429: total429,
    totalTimeouts,
    overall: {
      p50Ms: percentile(allLatencies, 50),
      p90Ms: percentile(allLatencies, 90),
      p95Ms: percentile(allLatencies, 95),
      p99Ms: percentile(allLatencies, 99),
      maxMs: allLatencies.length ? Number(allLatencies[allLatencies.length - 1]!.toFixed(2)) : 0,
    },
    endpoints: out,
  };
}

function recordMetric(
  map: Map<string, EndpointStats>,
  endpoint: string,
  durationMs: number,
  status: number,
  errorCode?: string,
  isTimeout = false,
) {
  let st = map.get(endpoint);
  if (!st) {
    st = {
      count: 0,
      latencies: [],
      statuses: {},
      errorCodes: {},
      rateLimited429: 0,
      timeouts: 0,
      errors: 0,
    };
    map.set(endpoint, st);
  }
  st.count += 1;
  st.latencies.push(durationMs);
  st.statuses[status] = (st.statuses[status] ?? 0) + 1;
  if (status === 429) st.rateLimited429 += 1;
  if (isTimeout) st.timeouts += 1;
  if (status >= 500 || isTimeout || (status >= 400 && status !== 429)) {
    st.errors += 1;
  }
  if (errorCode) {
    st.errorCodes[errorCode] = (st.errorCodes[errorCode] ?? 0) + 1;
  }
}

let horizonCacheHits = 0;
let horizonCacheMisses = 0;
const retryAfterValues = new Set<string>();

async function timedFetch(
  map: Map<string, EndpointStats>,
  label: string,
  url: string,
  init: RequestInit,
  timeoutMs = 8000,
): Promise<{ status: number; body: Record<string, unknown> | null; headers: Headers }> {
  const start = performance.now();
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, { ...init, signal: ctrl.signal });
    const elapsed = performance.now() - start;
    let body: Record<string, unknown> | null = null;
    try {
      body = (await res.json()) as Record<string, unknown>;
    } catch {
      body = null;
    }
    const errObj = body?.["error"] as { code?: string } | undefined;
    if (label === "GET /api/v1/ready" && res.status === 200 && body?.["horizonCache"]) {
      const hc = body["horizonCache"] as { cached?: boolean };
      if (hc.cached) horizonCacheHits += 1;
      else horizonCacheMisses += 1;
    }
    if (res.status === 429) {
      const ra = res.headers.get("retry-after");
      if (ra) retryAfterValues.add(ra);
    }
    recordMetric(map, label, elapsed, res.status, errObj?.code, false);
    return { status: res.status, body, headers: res.headers };
  } catch {
    const elapsed = performance.now() - start;
    recordMetric(map, label, elapsed, 0, "TIMEOUT_OR_CONN_ERR", true);
    return { status: 0, body: null, headers: new Headers() };
  } finally {
    clearTimeout(timer);
  }
}

async function authenticateVirtualUser(
  baseUrl: string,
  kp: Keypair,
  ip: string,
  map: Map<string, EndpointStats>,
): Promise<{ cookie: string; csrfToken: string } | null> {
  const origin = new URL(baseUrl).origin;
  const ch = await timedFetch(
    map,
    "POST /api/v1/auth/challenge",
    `${baseUrl}/api/v1/auth/challenge`,
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: origin,
        "X-Forwarded-For": ip,
      },
      body: JSON.stringify({ publicKey: kp.publicKey() }),
    },
  );
  if (ch.status !== 201 || !ch.body) return null;

  const challengeId = String(ch.body["challengeId"] ?? "");
  const msg = String(ch.body["challengeMessage"] ?? "");
  const sep43Digest = createHash("sha256")
    .update(`Stellar Signed Message:\n${msg}`, "utf8")
    .digest();
  const sig = Buffer.from(kp.sign(sep43Digest)).toString("base64");

  const ver = await timedFetch(map, "POST /api/v1/auth/verify", `${baseUrl}/api/v1/auth/verify`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Origin: origin,
      "X-Forwarded-For": ip,
    },
    body: JSON.stringify({
      challengeId,
      publicKey: kp.publicKey(),
      signature: sig,
      network: ch.body["network"],
      domain: ch.body["domain"],
      purpose: ch.body["purpose"],
    }),
  });
  if (ver.status !== 200 || !ver.body) return null;

  const setCookie = ver.headers.get("set-cookie") ?? "";
  const sessMatch = setCookie.match(/claimlift_session=([^;]+)/);
  const csrfToken = String(ver.body["csrfToken"] ?? "");
  if (!sessMatch?.[1] || !csrfToken) return null;
  return { cookie: `claimlift_session=${sessMatch[1]}`, csrfToken };
}

async function runHttpProfile(
  name: string,
  baseUrl: string,
  safeTxHash: string,
  users: readonly { kp: Keypair; ip: string; auth: { cookie: string; csrfToken: string } | null }[],
  concurrency: number,
  durationSeconds: number,
  thinkTimeMs: number,
) {
  const map = new Map<string, EndpointStats>();
  const origin = new URL(baseUrl).origin;
  const endTime = Date.now() + durationSeconds * 1000;
  const startedAt = performance.now();

  const workers = Array.from({ length: concurrency }, async (_, idx) => {
    const user = users[idx % users.length]!;
    let step = idx;
    while (Date.now() < endTime) {
      step += 1;
      const roll = step % 20;
      if (roll < 5) {
        await timedFetch(map, "GET /api/v1/health", `${baseUrl}/api/v1/health`, {
          headers: { "X-Forwarded-For": user.ip },
        });
      } else if (roll < 9) {
        await timedFetch(map, "GET /api/v1/ready", `${baseUrl}/api/v1/ready`, {
          headers: { "X-Forwarded-For": user.ip },
        });
      } else if (roll < 12) {
        await timedFetch(
          map,
          "GET /api/v1/receipts/{hash}",
          `${baseUrl}/api/v1/receipts/${safeTxHash}`,
          {
            headers: { "X-Forwarded-For": user.ip },
          },
        );
      } else if (roll < 15 && user.auth) {
        await timedFetch(map, "GET /api/v1/auth/session", `${baseUrl}/api/v1/auth/session`, {
          headers: {
            Cookie: user.auth.cookie,
            "X-Forwarded-For": user.ip,
          },
        });
      } else if (roll < 18 && user.auth) {
        await timedFetch(map, "GET /api/v1/attempts", `${baseUrl}/api/v1/attempts`, {
          headers: {
            Cookie: user.auth.cookie,
            "X-Forwarded-For": user.ip,
          },
        });
      } else {
        await timedFetch(map, "POST /api/v1/auth/challenge", `${baseUrl}/api/v1/auth/challenge`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Origin: origin,
            "X-Forwarded-For": user.ip,
          },
          body: JSON.stringify({ publicKey: user.kp.publicKey() }),
        });
      }
      if (thinkTimeMs > 0) {
        await new Promise((r) => setTimeout(r, thinkTimeMs));
      }
    }
  });

  await Promise.all(workers);
  const elapsedSec = Math.max(0.001, (performance.now() - startedAt) / 1000);
  const summary = summarizeStats(map);
  return {
    profile: name,
    concurrency,
    durationSeconds: Number(elapsedSec.toFixed(2)),
    rps: Number((summary.totalRequests / elapsedSec).toFixed(2)),
    ...summary,
  };
}

async function runModeCAndD(
  prisma: ReturnType<typeof createPrismaClient>,
  providerId: string,
  providerPub: string,
  issuerPub: string,
  runId: string,
) {
  const repos = createPostgresRepositories(prisma);
  const catalog = createPostgresProviderCatalog({
    prisma,
    providerSigner: {
      getPublicKey: async () => providerPub,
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
      getPublicKey: async () => providerPub,
      signVerifiedTransaction: async (xdr) => xdr,
    },
    submitter: {
      submitTransaction: async () => ({
        outcome: "TIMEOUT",
        txHash: null,
        ledgerSequence: null,
        errorMessage: "mock",
      }),
      lookupTransactionByHash: async (txHash: string): Promise<LedgerTransactionLookupResult> => ({
        found: false,
        successful: false,
        txHash,
        ledgerSequence: null,
        envelopeXdr: null,
        feeChargedStroops: null,
      }),
    },
    horizonClient: createTestnetHorizonClient(),
    persistenceMode: "POSTGRESQL",
    acceptQuoteAndCreateAttemptTx: repos.acceptQuoteAndCreateAttemptTx,
  });
  const quoteService = createQuoteService({
    quotes: repos.quoteRepo,
    providerCatalog: catalog,
    createQuoteWithReservationTx: async (q) => {
      await prisma.$transaction(async (tx) => {
        const inv = await tx.providerInventory.findFirst({
          where: {
            providerId: q.providerId,
            network: "TESTNET",
            assetCode: "XLM",
            status: "ACTIVE",
          },
        });
        if (!inv) throw new Error("NO_INV");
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
        const invSvc = createPostgresProviderInventoryService(prisma);
        await invSvc.reserveForQuote(tx, {
          inventoryId: inv.id,
          quoteId: q.quoteId,
          amountStroops: BigInt(q.breakdown.xlmFundingStroops),
          expiresAt: new Date(q.expiresAt),
        });
      });
    },
  });

  const users = Array.from({ length: 100 }, (_, i) => ({
    kp: Keypair.random(),
    balanceId: `00000000${String(i).padStart(8, "0")}${"ab".repeat(28)}`,
  }));

  const latenciesQuote: number[] = [];
  const latenciesAccept: number[] = [];
  const latenciesXdrVerify: number[] = [];
  let quoteOk = 0;
  let quoteFail = 0;
  let acceptOk = 0;
  let xdrVerifyOk = 0;
  let negativeRejected = 0;

  const t0 = performance.now();
  await Promise.all(
    users.map(async (u, i) => {
      const now = new Date();
      const snapshot: ClaimSnapshot = {
        snapshotId: `snap_${runId}_${i}`,
        balanceId: u.balanceId,
        recipientPublicKey: u.kp.publicKey(),
        asset: { code: "TLIFT2", issuer: issuerPub },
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
          observedAt: now.toISOString(),
          isFresh: true,
        },
        ledgerDataComplete: true,
      };

      const qStart = performance.now();
      try {
        const quote = await quoteService.createQuote({
          sessionId: `${runId}_sess_${i}`,
          snapshot,
        });
        latenciesQuote.push(performance.now() - qStart);
        quoteOk += 1;

        const aStart = performance.now();
        const attempt = await orchestrator.acceptQuoteAndCreateAttempt({
          sessionId: `${runId}_sess_${i}`,
          idempotencyKey: `${runId}_idem_${i}`,
          quoteId: quote.quoteId,
          expected: {
            recipientPublicKey: u.kp.publicKey(),
            balanceId: u.balanceId,
            assetCode: "TLIFT2",
            assetIssuer: issuerPub,
          },
        });
        latenciesAccept.push(performance.now() - aStart);
        acceptOk += 1;

        // Mode D: build + verify canonical 4-op XDR & negative altered-recipient rejection
        const xStart = performance.now();
        const params = buildRecoveryTxParamsFromQuote(quote, "100000");
        const drafted = buildCanonicalRecoveryTransaction(params);
        verifyCanonicalRecoveryTransaction(drafted.xdr, params);
        latenciesXdrVerify.push(performance.now() - xStart);
        xdrVerifyOk += 1;

        try {
          verifyCanonicalRecoveryTransaction(drafted.xdr, {
            ...params,
            recipientPublicKey: Keypair.random().publicKey(),
          });
        } catch {
          negativeRejected += 1;
        }
        void attempt;
      } catch {
        latenciesQuote.push(performance.now() - qStart);
        quoteFail += 1;
      }
    }),
  );

  const totalSec = (performance.now() - t0) / 1000;
  const sQ = [...latenciesQuote].sort((a, b) => a - b);
  const sA = [...latenciesAccept].sort((a, b) => a - b);
  const sX = [...latenciesXdrVerify].sort((a, b) => a - b);

  return {
    totalDurationSec: Number(totalSec.toFixed(2)),
    quoteOk,
    quoteFail,
    acceptOk,
    xdrVerifyOk,
    negativeRejected,
    quoteLatencyMs: {
      p50: percentile(sQ, 50),
      p95: percentile(sQ, 95),
      p99: percentile(sQ, 99),
      max: percentile(sQ, 100),
    },
    acceptLatencyMs: {
      p50: percentile(sA, 50),
      p95: percentile(sA, 95),
      p99: percentile(sA, 99),
      max: percentile(sA, 100),
    },
    xdrVerifyLatencyMs: {
      p50: percentile(sX, 50),
      p95: percentile(sX, 95),
      p99: percentile(sX, 99),
      max: percentile(sX, 100),
    },
  };
}

async function runModeEWorkerPressure(
  prisma: ReturnType<typeof createPrismaClient>,
  providerId: string,
  providerKp: Keypair,
  issuerPub: string,
  workerCount: number,
  jobCount: number,
  runId: string,
) {
  const repos = createPostgresRepositories(prisma);
  const workerRepo = createPostgresWorkerRepository(prisma);
  const invSvc = createPostgresProviderInventoryService(prisma);
  const logger = createStructuredLogger(() => {});

  // Seed `jobCount` UNKNOWN attempts + ReconciliationJobs
  const expectedHashes = new Set<string>();
  const mockTxs = new Map<string, LedgerTransactionLookupResult>();

  for (let i = 0; i < jobCount; i++) {
    const rcpt = Keypair.random();
    const balId = `00000000${String(i + 500).padStart(8, "0")}${"cd".repeat(28)}`;
    const qId = `q_w_${runId}_${workerCount}_${i}`;
    const aId = `att_w_${runId}_${workerCount}_${i}`;
    const now = new Date();
    const exp = new Date(now.getTime() + 300_000);

    await prisma.quote.create({
      data: {
        id: qId,
        sessionId: `${runId}_ws_${i}`,
        recipientPublicKey: rcpt.publicKey(),
        balanceId: balId,
        assetCode: "TLIFT2",
        assetIssuer: issuerPub,
        providerId,
        providerPublicKey: providerKp.publicKey(),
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
        expectedRemainingSpendableXlmStroops: 100_000n,
        status: "ACCEPTED",
        createdAt: now,
        expiresAt: exp,
      },
    });

    const inv = await prisma.providerInventory.findFirst({
      where: { providerId, network: "TESTNET", assetCode: "XLM", status: "ACTIVE" },
    });
    if (inv) {
      await prisma.$transaction((tx) =>
        invSvc.reserveForQuote(tx, {
          inventoryId: inv.id,
          quoteId: qId,
          amountStroops: 5_500_000n,
          expiresAt: exp,
        }),
      );
    }

    const qObj = (await repos.quoteRepo.getById(qId))!;
    const params = buildRecoveryTxParamsFromQuote(qObj, "1000");
    const drafted = buildCanonicalRecoveryTransaction(params);
    expectedHashes.add(drafted.txHashHex);

    await prisma.attempt.create({
      data: {
        id: aId,
        sessionId: `${runId}_ws_${i}`,
        quoteId: qId,
        recipientPublicKey: rcpt.publicKey(),
        balanceId: balId,
        assetCode: "TLIFT2",
        assetIssuer: issuerPub,
        network: "TESTNET",
        status: "UNKNOWN",
        idempotencyKey: `${runId}_wi_${workerCount}_${i}`,
        requestBodyDigest: `dig_${i}`,
        txBodyHash: drafted.txHashHex,
        expectedTxHash: drafted.txHashHex,
        draftTxXdr: drafted.xdr,
        createdAt: now,
        updatedAt: now,
      },
    });

    await prisma.reconciliationJob.create({
      data: {
        attemptId: aId,
        expectedTxHash: drafted.txHashHex,
        status: "PENDING",
        nextRunAt: now,
      },
    });

    const mod = i % 10;
    if (mod < 7) {
      mockTxs.set(drafted.txHashHex, {
        found: true,
        successful: true,
        txHash: drafted.txHashHex,
        ledgerSequence: 6446100 + i,
        envelopeXdr: drafted.xdr,
        feeChargedStroops: "400",
        actualClaimedStroops: "1000000000",
        actualXlmFundedStroops: "5500000",
        actualProviderCompensationStroops: "1100000",
      });
    } else if (mod < 9) {
      mockTxs.set(drafted.txHashHex, {
        found: true,
        successful: false,
        txHash: drafted.txHashHex,
        ledgerSequence: 6446100 + i,
        envelopeXdr: drafted.xdr,
        feeChargedStroops: "400",
      });
    } else {
      mockTxs.set(drafted.txHashHex, {
        found: false,
        successful: false,
        txHash: drafted.txHashHex,
        ledgerSequence: null,
        envelopeXdr: null,
        feeChargedStroops: null,
      });
    }
  }

  const mockSubmitter: StellarSubmitterPort = {
    submitTransaction: async (): Promise<HorizonSubmissionOutcome> => ({
      outcome: "TIMEOUT",
      txHash: null,
      ledgerSequence: null,
      errorMessage: "mock",
    }),
    lookupTransactionByHash: async (txHash: string): Promise<LedgerTransactionLookupResult> =>
      mockTxs.get(txHash) ?? {
        found: false,
        successful: false,
        txHash,
        ledgerSequence: null,
        envelopeXdr: null,
        feeChargedStroops: null,
      },
  };

  const t0 = performance.now();
  let totalConfirmed = 0;
  let totalFailed = 0;
  let totalRescheduled = 0;

  const workers = Array.from({ length: workerCount }, (_, idx) =>
    createReconciliationWorker({
      workerId: `load_w_${workerCount}_${idx}`,
      workerRepo,
      attempts: repos.attemptRepo,
      quotes: repos.quoteRepo,
      receipts: repos.receiptRepo,
      leases: repos.leaseStore,
      submitter: mockSubmitter,
      onReservationConsumed: async (quoteId) => {
        await invSvc.consumeReservationByQuoteId(quoteId);
      },
      batchSize: 10,
      maxRetries: 2,
      logger,
    }),
  );

  // Drain queue with concurrent worker ticks
  for (let round = 0; round < 15; round++) {
    const ticks = await Promise.all(workers.map((w) => w.runOnce()));
    let claimed = 0;
    for (const t of ticks) {
      claimed += t.jobsClaimed;
      totalConfirmed += t.jobsConfirmed;
      totalFailed += t.jobsFailed;
      totalRescheduled += t.jobsRescheduled;
    }
    if (claimed === 0) break;
  }

  const elapsedSec = Math.max(0.001, (performance.now() - t0) / 1000);
  const receiptCount = await prisma.receipt.count({
    where: { txHash: { in: Array.from(expectedHashes) } },
  });

  return {
    workerCount,
    jobCount,
    durationSec: Number(elapsedSec.toFixed(2)),
    throughputJobsPerSec: Number(((totalConfirmed + totalFailed) / elapsedSec).toFixed(2)),
    totalConfirmed,
    totalFailed,
    totalRescheduled,
    receiptCount,
  };
}

async function main() {
  const cfgPath = path.join(process.cwd(), "scripts", "load", "load-config.json");
  const cfg = JSON.parse(fs.readFileSync(cfgPath, "utf8")) as {
    targetBaseUrl: string;
    safeTestnetTxHash: string;
    profiles: {
      baseline: { concurrency: number; durationSeconds: number; thinkTimeMs: number };
      ramp: { stages: number[]; stageSeconds: number; thinkTimeMs: number };
      sustained: { concurrency: number; durationSeconds: number; thinkTimeMs: number };
      burst: { baseConcurrency: number; burstConcurrency: number; burstSeconds: number };
    };
    workerPressure: { jobCount: number };
  };

  const prisma = createPrismaClient();
  await prisma.$connect();

  const elMonitor = monitorEventLoopDelay({ resolution: 20 });
  elMonitor.enable();
  const cpuStart = process.cpuUsage();

  const runId = `lt_${Date.now()}`;
  const providerKp = Keypair.random();
  const issuerPub = "GDH7DQVE3Z2B7FGBVHOUFHSW3WAG7ECPX43OOVGQFIT7D3NOW7ZO5ACU";
  const providerId = `prov_${runId}`;

  await prisma.provider.create({
    data: {
      id: providerId,
      publicKey: providerKp.publicKey(),
      network: "TESTNET",
      status: "ACTIVE",
      supportedAssets: [{ code: "TLIFT2", issuer: issuerPub }],
    },
  });
  await prisma.providerInventory.create({
    data: {
      id: `inv_${runId}`,
      providerId,
      network: "TESTNET",
      assetCode: "XLM",
      assetIssuer: null,
      availableAmountStroops: 100_000_000_000n,
      reservedAmountStroops: 0n,
      minClaimAmountStroops: 1_000_000n,
      maxClaimAmountStroops: 100_000_000_000n,
      status: "ACTIVE",
    },
  });

  // Prepare 100 virtual users with distinct synthetic X-Forwarded-For IPs & pre-authenticated sessions
  const authPrepMap = new Map<string, EndpointStats>();
  const virtualUsers = await Promise.all(
    Array.from({ length: 100 }, async (_, i) => {
      const kp = Keypair.random();
      const ip = `10.99.${Math.floor(i / 250)}.${(i % 250) + 1}`;
      const auth = await authenticateVirtualUser(cfg.targetBaseUrl, kp, ip, authPrepMap);
      return { kp, ip, auth };
    }),
  );

  // Shared-NAT Rate Limit Test (25 rapid requests from single IP 127.0.0.1)
  const natMap = new Map<string, EndpointStats>();
  await Promise.all(
    Array.from({ length: 25 }, () =>
      timedFetch(
        natMap,
        "POST /api/v1/auth/challenge (Shared NAT)",
        `${cfg.targetBaseUrl}/api/v1/auth/challenge`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Origin: new URL(cfg.targetBaseUrl).origin,
          },
          body: JSON.stringify({ publicKey: Keypair.random().publicKey() }),
        },
      ),
    ),
  );

  const baseline = await runHttpProfile(
    "baseline",
    cfg.targetBaseUrl,
    cfg.safeTestnetTxHash,
    virtualUsers,
    cfg.profiles.baseline.concurrency,
    cfg.profiles.baseline.durationSeconds,
    cfg.profiles.baseline.thinkTimeMs,
  );

  const rampResults = [];
  for (const stage of cfg.profiles.ramp.stages) {
    rampResults.push(
      await runHttpProfile(
        `ramp_${stage}`,
        cfg.targetBaseUrl,
        cfg.safeTestnetTxHash,
        virtualUsers,
        stage,
        cfg.profiles.ramp.stageSeconds,
        cfg.profiles.ramp.thinkTimeMs,
      ),
    );
  }

  const sustained = await runHttpProfile(
    "sustained_100",
    cfg.targetBaseUrl,
    cfg.safeTestnetTxHash,
    virtualUsers,
    cfg.profiles.sustained.concurrency,
    cfg.profiles.sustained.durationSeconds,
    cfg.profiles.sustained.thinkTimeMs,
  );

  const burst = await runHttpProfile(
    "burst_100",
    cfg.targetBaseUrl,
    cfg.safeTestnetTxHash,
    virtualUsers,
    cfg.profiles.burst.burstConcurrency,
    cfg.profiles.burst.burstSeconds,
    50,
  );

  const burstRecovery = await runHttpProfile(
    "burst_recovery_10",
    cfg.targetBaseUrl,
    cfg.safeTestnetTxHash,
    virtualUsers,
    cfg.profiles.burst.baseConcurrency,
    20,
    500,
  );

  const modeCD = await runModeCAndD(prisma, providerId, providerKp.publicKey(), issuerPub, runId);

  const worker1 = await runModeEWorkerPressure(
    prisma,
    providerId,
    providerKp,
    issuerPub,
    1,
    100,
    runId,
  );
  const worker2 = await runModeEWorkerPressure(
    prisma,
    providerId,
    providerKp,
    issuerPub,
    2,
    100,
    runId,
  );
  const worker4 = await runModeEWorkerPressure(
    prisma,
    providerId,
    providerKp,
    issuerPub,
    4,
    100,
    runId,
  );

  // Part 7: Database Consistency Checks
  const negInv = await prisma.providerInventory.count({
    where: { availableAmountStroops: { lt: 0 } },
  });
  const negRes = await prisma.providerInventory.count({
    where: { reservedAmountStroops: { lt: 0 } },
  });
  const dbStats = await prisma.$queryRawUnsafe<
    { active_conns: number; idle_conns: number; deadlocks: number; xact_commit: number }[]
  >(
    `SELECT
       (SELECT count(*)::int FROM pg_stat_activity WHERE datname = current_database() AND state = 'active') AS active_conns,
       (SELECT count(*)::int FROM pg_stat_activity WHERE datname = current_database() AND state = 'idle') AS idle_conns,
       (SELECT deadlocks::int FROM pg_stat_database WHERE datname = current_database()) AS deadlocks,
       (SELECT xact_commit::int FROM pg_stat_database WHERE datname = current_database()) AS xact_commit`,
  );

  const cpuUsed = process.cpuUsage(cpuStart);
  const mem = process.memoryUsage();
  elMonitor.disable();

  const report = {
    runId,
    timestamp: new Date().toISOString(),
    authPrep: summarizeStats(authPrepMap),
    sharedNatTest: summarizeStats(natMap),
    profiles: { baseline, ramp: rampResults, sustained, burst, burstRecovery },
    horizonCacheStats: {
      hits: horizonCacheHits,
      misses: horizonCacheMisses,
      hitRatio:
        horizonCacheHits + horizonCacheMisses > 0
          ? Number((horizonCacheHits / (horizonCacheHits + horizonCacheMisses)).toFixed(4))
          : 0,
    },
    retryAfterSamples: Array.from(retryAfterValues),
    modeCD,
    workerPressure: [worker1, worker2, worker4],
    consistencyChecks: {
      negativeAvailableInventory: negInv,
      negativeReservedInventory: negRes,
      dbStats: dbStats[0] ?? null,
    },
    harnessMetrics: {
      eventLoopDelayMs: {
        p50: Number((elMonitor.percentile(50) / 1e6).toFixed(2)),
        p99: Number((elMonitor.percentile(99) / 1e6).toFixed(2)),
        max: Number((elMonitor.max / 1e6).toFixed(2)),
      },
      memoryMB: {
        rss: Number((mem.rss / 1e6).toFixed(2)),
        heapUsed: Number((mem.heapUsed / 1e6).toFixed(2)),
      },
      cpuUserMs: Math.round(cpuUsed.user / 1000),
      cpuSystemMs: Math.round(cpuUsed.system / 1000),
    },
  };

  fs.mkdirSync(path.join(process.cwd(), "docs", "performance"), { recursive: true });
  fs.writeFileSync(
    path.join(process.cwd(), "docs", "performance", "raw-results.json"),
    JSON.stringify(report, null, 2) + "\n",
    "utf8",
  );

  console.log(JSON.stringify(report, null, 2));
  await prisma.$disconnect();
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : "Load suite failed.");
  process.exit(1);
});

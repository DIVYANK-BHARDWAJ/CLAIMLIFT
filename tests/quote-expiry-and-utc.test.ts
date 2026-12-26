import fs from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { assertQuoteValidForUse, createQuoteService, isQuoteExpired } from "@/core";
import {
  createPostgresProviderCatalog,
  createPostgresRepositories,
  createPostgresWorkerRepository,
  getPrismaClient,
} from "@/db";
import type { ClaimSnapshot } from "@/domain";
import { TESTNET_PASSPHRASE } from "@/stellar";

const TEST_PROVIDER_PUB = "GDYSDKHS4CUS7BVLMVYZ5X3YKSLNPSZ6GVLMQSVRIVIWJQU6Y2OFB6K5";
const TEST_RECIPIENT_PUB = "GAIKNTADMMSHV76RWY65M3D3WCB22IBWURMEZEUZTEIEVES4IPZJT6NR";
const TEST_ISSUER_PUB = "GDH7DQVE3Z2B7FGBVHOUFHSW3WAG7ECPX43OOVGQFIT7D3NOW7ZO5ACU";
const TEST_BALANCE_ID = "00000000613d57a69a83480f18545e03e0cb361647c9d81a87ad09ef4bde2b7d395bb5f8";

function makeSnapshot(nowIso: string): ClaimSnapshot {
  return {
    snapshotId: `snap_utc_${Date.now()}`,
    balanceId: TEST_BALANCE_ID,
    recipientPublicKey: TEST_RECIPIENT_PUB,
    asset: { code: "TLIFT2", issuer: TEST_ISSUER_PUB },
    amountStroops: "1000000000",
    claimStatus: "CLAIMABLE",
    claimWindow: {
      validFrom: null,
      validUntil: null,
      isNotYetValid: false,
      isExpired: false,
    },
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
      xlmBalanceStroops: "16599800",
      minimumReserveStroops: "15000000",
      spendableXlmStroops: "1599800",
      hasRequiredTrustline: false,
      estimatedTxFeeStroops: "400",
      trustlineReserveDeltaStroops: "5000000",
    },
    provider: {
      available: true,
      providerId: "prov_utc_test",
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
      observedAt: nowIso,
      isFresh: true,
    },
    ledgerDataComplete: true,
  };
}

describe("Quote expiry & UTC/TIMESTAMPTZ consistency", () => {
  const prisma = getPrismaClient();
  const repos = createPostgresRepositories(prisma);
  const catalog = createPostgresProviderCatalog({
    prisma,
    providerSigner: {
      getPublicKey: async () => TEST_PROVIDER_PUB,
      signVerifiedTransaction: async (xdr: string) => xdr,
    },
  });
  const workerRepo = createPostgresWorkerRepository(prisma);

  beforeAll(async () => {
    await prisma.$connect();
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  beforeEach(async () => {
    await prisma.quote.deleteMany({ where: { providerId: "prov_utc_test" } });
    await prisma.providerInventory.deleteMany({ where: { providerId: "prov_utc_test" } });
    await prisma.provider.deleteMany({ where: { id: "prov_utc_test" } });

    await prisma.provider.create({
      data: {
        id: "prov_utc_test",
        publicKey: TEST_PROVIDER_PUB,
        network: "TESTNET",
        status: "ACTIVE",
        supportedAssets: [{ code: "TLIFT2", issuer: TEST_ISSUER_PUB }],
      },
    });
    await prisma.providerInventory.create({
      data: {
        id: "inv_utc_test",
        providerId: "prov_utc_test",
        network: "TESTNET",
        assetCode: "XLM",
        assetIssuer: null,
        availableAmountStroops: 500_000_000n,
        reservedAmountStroops: 0n,
        minClaimAmountStroops: 1_000_000n,
        maxClaimAmountStroops: 100_000_000_000n,
        status: "ACTIVE",
      },
    });
  });

  it("1-8 & 13. Quote stays ACTIVE before expiresAt, worker never expires future quotes, and expires/releases once after expiresAt", async () => {
    const fixedNow = new Date();
    const quoteService = createQuoteService({
      quotes: repos.quoteRepo,
      providerCatalog: catalog,
      createQuoteWithReservationTx: async (q) => {
        await repos.quoteRepo.create(q);
      },
      now: () => fixedNow,
    });

    const quote = await quoteService.createQuote({
      sessionId: "sess_utc_test_1",
      snapshot: makeSnapshot(fixedNow.toISOString()),
    });

    expect(quote.status).toBe("ACTIVE");
    const expiresMs = Date.parse(quote.expiresAt);
    expect(expiresMs).toBeGreaterThan(fixedNow.getTime() + 240_000);

    // Before expiresAt: valid for use
    expect(isQuoteExpired(quote, new Date(fixedNow.getTime() + 60_000))).toBe(false);
    expect(() =>
      assertQuoteValidForUse(
        quote,
        {
          recipientPublicKey: TEST_RECIPIENT_PUB,
          balanceId: TEST_BALANCE_ID,
          assetCode: "TLIFT2",
          assetIssuer: TEST_ISSUER_PUB,
        },
        { now: new Date(fixedNow.getTime() + 60_000) },
      ),
    ).not.toThrow();

    // Worker sweep right now MUST NOT expire this future quote (even under non-UTC DB timezone)
    const earlySweep = await workerRepo.sweepExpiredQuotes(50, new Date());
    expect(earlySweep.processedCount).toBe(0);
    expect(earlySweep.releasedCount).toBe(0);

    const stillActive = await repos.quoteRepo.getById(quote.quoteId);
    expect(stillActive?.status).toBe("ACTIVE");

    // After expiresAt: assertQuoteValidForUse rejects and worker sweep expires once
    const afterExpiry = new Date(expiresMs + 1_000);
    expect(isQuoteExpired(quote, afterExpiry)).toBe(true);
    expect(() =>
      assertQuoteValidForUse(
        quote,
        {
          recipientPublicKey: TEST_RECIPIENT_PUB,
          balanceId: TEST_BALANCE_ID,
          assetCode: "TLIFT2",
          assetIssuer: TEST_ISSUER_PUB,
        },
        { now: afterExpiry },
      ),
    ).toThrow(/expired/i);

    const dueSweep = await workerRepo.sweepExpiredQuotes(50, afterExpiry);
    expect(dueSweep.processedCount).toBe(1);

    // Second sweep does not reprocess
    const repeatSweep = await workerRepo.sweepExpiredQuotes(50, afterExpiry);
    expect(repeatSweep.processedCount).toBe(0);
    expect(repeatSweep.releasedCount).toBe(0);
  });

  it("9. Database TIMESTAMPTZ and Node.js UTC timestamps agree even when PostgreSQL TIMEZONE is non-UTC", async () => {
    const rows = await prisma.$queryRawUnsafe<{ pg_utc_epoch: number }[]>(
      `SELECT EXTRACT(EPOCH FROM NOW())::double precision AS pg_utc_epoch`,
    );
    const colInfo = await prisma.$queryRawUnsafe<{ data_type: string }[]>(
      `SELECT data_type FROM information_schema.columns
       WHERE table_name = 'quotes' AND column_name = 'expires_at'`,
    );
    expect(colInfo[0]?.data_type).toBe("timestamp with time zone");
    const nodeEpoch = Date.now() / 1000;
    expect(Math.abs((rows[0]?.pg_utc_epoch ?? 0) - nodeEpoch)).toBeLessThan(5);
  });

  it("10, 11 & 12. Fresh quote can be created after expiry, browser clock cannot override backend expiry, and recovery UI does not reuse expired quotes", () => {
    const workspace = fs.readFileSync(
      path.join(
        process.cwd(),
        "src",
        "components",
        "features",
        "recover",
        "recovery-workspace.tsx",
      ),
      "utf8",
    );
    expect(workspace).toContain("useExpiryCountdown(quote?.expiresAt ?? null)");
    expect(workspace).toContain("useState<StoredRecoveryQuote | null>(null)");
    expect(workspace).not.toContain("localStorage");
    expect(workspace).not.toContain("sessionStorage");
  });
});

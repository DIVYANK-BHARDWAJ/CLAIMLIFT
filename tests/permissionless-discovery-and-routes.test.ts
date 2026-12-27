import { randomUUID } from "node:crypto";
import { Keypair, Networks } from "@stellar/stellar-sdk";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  buildSelfRecoveryTransaction,
  createTestnetHorizonClient,
  decimalToStroopsString,
  inspectAccountClaims,
  verifySelfRecoveryTransaction,
  type StellarHorizonClient,
} from "@/stellar";
import { TransactionBuilder } from "@stellar/stellar-sdk";
import { createPostgresProviderCatalog, createPrismaClient } from "@/db";
import type { ClaimSnapshot } from "@/domain";

const TEST_DATABASE_URL = process.env["TEST_DATABASE_URL"] ?? process.env["DATABASE_URL"];
const describeIfDb = TEST_DATABASE_URL ? describe : describe.skip;

describe("Permissionless Discovery, Exact Decimal Parsing & Self-Recovery Routes", () => {
  it("parses exact decimal strings to stroops without floating-point rounding", () => {
    expect(decimalToStroopsString("100.0000000")).toBe("1000000000");
    expect(decimalToStroopsString("0.55")).toBe("5500000");
    expect(decimalToStroopsString("99.1234567")).toBe("991234567");
    expect(decimalToStroopsString("0.0000001")).toBe("1");
  });

  it("builds Route A (DIRECT_CLAIM, 1 op) and Route B (SELF_FUNDED_TRUSTLINE_AND_CLAIM, 2 ops) on Testnet only", () => {
    const rcpt = Keypair.random().publicKey();
    const issuer = Keypair.random().publicKey();
    const balanceId = "00000000" + "ab".repeat(32);

    const routeA = buildSelfRecoveryTransaction({
      recipientPublicKey: rcpt,
      recipientSequence: "100",
      balanceId,
      assetCode: "XLM",
      assetIssuer: null,
      isNativeAsset: true,
      includeTrustline: false,
    });
    expect(routeA.route).toBe("DIRECT_CLAIM");
    expect(routeA.operations).toHaveLength(1);
    expect(routeA.operations[0]?.type).toBe("CLAIM_CLAIMABLE_BALANCE");

    const routeB = buildSelfRecoveryTransaction({
      recipientPublicKey: rcpt,
      recipientSequence: "100",
      balanceId,
      assetCode: "USDC",
      assetIssuer: issuer,
      isNativeAsset: false,
      includeTrustline: true,
    });
    expect(routeB.route).toBe("SELF_FUNDED_TRUSTLINE_AND_CLAIM");
    expect(routeB.operations).toHaveLength(2);
    expect(routeB.operations[0]?.type).toBe("CHANGE_TRUST");
    expect(routeB.operations[1]?.type).toBe("CLAIM_CLAIMABLE_BALANCE");

    expect(() =>
      buildSelfRecoveryTransaction({
        networkPassphrase: Networks.PUBLIC,
        recipientPublicKey: rcpt,
        recipientSequence: "100",
        balanceId,
        assetCode: "USDC",
        assetIssuer: issuer,
        isNativeAsset: false,
        includeTrustline: true,
      }),
    ).toThrow(/Testnet/i);
  });

  it("horizon client class exposes paginated claimant lookup", () => {
    const client = createTestnetHorizonClient();
    expect(typeof client.fetchClaimableBalancesForClaimant).toBe("function");
    expect(typeof client.fetchClaimableBalancesPage).toBe("function");
  });

  it("verifies signed Route A and Route B self-recovery transactions and rejects tampering/missing signatures", () => {
    const rcptKp = Keypair.random();
    const issuer = Keypair.random().publicKey();
    const balanceId = "00000000" + "ab".repeat(32);

    const routeA = buildSelfRecoveryTransaction({
      recipientPublicKey: rcptKp.publicKey(),
      recipientSequence: "100",
      balanceId,
      assetCode: "XLM",
      assetIssuer: null,
      isNativeAsset: true,
      includeTrustline: false,
    });

    // Unsigned XDR must be rejected
    expect(() =>
      verifySelfRecoveryTransaction(routeA.xdr, {
        recipientPublicKey: rcptKp.publicKey(),
        balanceId,
        assetCode: "XLM",
        assetIssuer: null,
        isNativeAsset: true,
      }),
    ).toThrow();

    const txA = TransactionBuilder.fromXDR(routeA.xdr, Networks.TESTNET);
    txA.sign(rcptKp);
    const verifiedA = verifySelfRecoveryTransaction(txA.toXDR(), {
      recipientPublicKey: rcptKp.publicKey(),
      balanceId,
      assetCode: "XLM",
      assetIssuer: null,
      isNativeAsset: true,
    });
    expect(verifiedA.route).toBe("DIRECT_CLAIM");

    const routeB = buildSelfRecoveryTransaction({
      recipientPublicKey: rcptKp.publicKey(),
      recipientSequence: "101",
      balanceId,
      assetCode: "USDC",
      assetIssuer: issuer,
      isNativeAsset: false,
      includeTrustline: true,
    });
    const txB = TransactionBuilder.fromXDR(routeB.xdr, Networks.TESTNET);
    txB.sign(rcptKp);
    const verifiedB = verifySelfRecoveryTransaction(txB.toXDR(), {
      recipientPublicKey: rcptKp.publicKey(),
      balanceId,
      assetCode: "USDC",
      assetIssuer: issuer,
      isNativeAsset: false,
    });
    expect(verifiedB.route).toBe("SELF_FUNDED_TRUSTLINE_AND_CLAIM");

    // Wrong balanceId must be rejected
    expect(() =>
      verifySelfRecoveryTransaction(txB.toXDR(), {
        recipientPublicKey: rcptKp.publicKey(),
        balanceId: "00000000" + "cd".repeat(32),
        assetCode: "USDC",
        assetIssuer: issuer,
        isNativeAsset: false,
      }),
    ).toThrow(/balanceId/i);
  });

  it("inspectAccountClaims returns cursor pagination metadata and recommendedRoute for native & issued claims", async () => {
    const rcpt = Keypair.random().publicKey();
    const issuer = Keypair.random().publicKey();
    const mockClient: StellarHorizonClient = {
      config: {
        network: "TESTNET",
        networkPassphrase: Networks.TESTNET,
        horizonUrl: "https://horizon-testnet.stellar.org",
        timeoutMs: 5000,
      },
      fetchLatestLedger: async () => ({
        sequence: 6456613,
        closedAt: new Date().toISOString(),
        baseReserveInStroops: 5_000_000,
        baseFeeInStroops: 100,
        networkPassphrase: Networks.TESTNET,
      }),
      fetchAccount: async () => ({
        id: rcpt,
        sequence: "100",
        subentry_count: 0,
        num_sponsoring: 0,
        num_sponsored: 0,
        last_modified_ledger: 6456610,
        balances: [{ asset_type: "native", balance: "1.0000000" }],
      }),
      fetchClaimableBalancesForClaimant: async () => [],
      fetchClaimableBalancesPage: async () => ({
        records: [
          {
            id: "00000000" + "aa".repeat(32),
            asset: "native",
            amount: "10.0000000",
            last_modified_ledger: 6456600,
            claimants: [{ destination: rcpt, predicate: { unconditional: true } }],
          },
          {
            id: "00000000" + "bb".repeat(32),
            asset: `USDC:${issuer}`,
            amount: "50.0000000",
            last_modified_ledger: 6456600,
            claimants: [{ destination: rcpt, predicate: { unconditional: true } }],
          },
        ],
        nextCursor: "cursor_page_2",
        hasMore: true,
      }),
      fetchClaimableBalanceById: async () => null,
      fetchAsset: async () => ({
        asset_type: "credit_alphanum4",
        asset_code: "USDC",
        asset_issuer: issuer,
        flags: {
          auth_required: false,
          auth_revocable: false,
          auth_immutable: false,
          auth_clawback_enabled: false,
        },
      }),
    };

    const res = await inspectAccountClaims(rcpt, { client: mockClient, limit: 2 });
    expect(res.pagination).toEqual({
      limit: 2,
      nextCursor: "cursor_page_2",
      hasMore: true,
    });
    expect(res.claims).toHaveLength(2);
    expect(res.claims[0]?.recommendedRoute).toBe("DIRECT_CLAIM");
    expect(res.claims[1]?.recommendedRoute).toBe("UNSUPPORTED_OR_BLOCKED");
  });
});

describeIfDb("Dynamic AssetRegistry & ProviderAssetSupport", () => {
  const prisma = createPrismaClient(TEST_DATABASE_URL);
  const runId = `dyn_${Date.now()}`;
  const providerKp = Keypair.random();
  const issuerKp = Keypair.random();
  const providerId = `prov_${runId}`;
  const invId = `inv_${runId}`;
  const assetId = `TESTNET:USDX:${issuerKp.publicKey()}`;
  const supportId = `pas_${runId}`;

  beforeAll(async () => {
    await prisma.$connect();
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
        availableAmountStroops: 500_000_000n,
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
        pricingSource: "DEMO_FIXED_POLICY",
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
        maxSingleFundingStroops: 10_000_000n,
        dailyFundingCapStroops: 500_000_000n,
        trustlineStatus: "VERIFIED",
        trustlineAuthorized: true,
        enabled: true,
      },
    });
  });

  afterAll(async () => {
    await prisma.providerAssetSupport.deleteMany({ where: { id: supportId } });
    await prisma.assetRegistry.deleteMany({ where: { id: assetId } });
    await prisma.providerInventory.deleteMany({ where: { id: invId } });
    await prisma.provider.deleteMany({ where: { id: providerId } });
    await prisma.$disconnect();
  });

  function makeSnap(code: string, issuer: string): ClaimSnapshot {
    return {
      snapshotId: `snap_${randomUUID()}`,
      balanceId: "00000000" + "ab".repeat(32),
      recipientPublicKey: Keypair.random().publicKey(),
      asset: { code, issuer },
      amountStroops: "1000000000",
      claimStatus: "CLAIMABLE",
      claimWindow: { validFrom: null, validUntil: null, isNotYetValid: false, isExpired: false },
      claimant: { isRecipientListed: true, predicateSatisfied: true, predicateSummary: "Unconditional" },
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
        networkPassphrase: Networks.TESTNET,
        ledgerSequence: 6456613,
        observedAt: new Date().toISOString(),
        isFresh: true,
      },
      ledgerDataComplete: true,
    };
  }

  it("resolves dynamic DB-approved assets without env vars and rejects unapproved/attacker assets", async () => {
    const catalog = createPostgresProviderCatalog({
      prisma,
      providerSigner: {
        getPublicKey: async () => providerKp.publicKey(),
        signVerifiedTransaction: async (xdr) => xdr,
      },
    });

    const approved = await catalog.selectOfferForClaim(makeSnap("USDX", issuerKp.publicKey()));
    expect(approved.providerId).toBe(providerId);
    expect(approved.providerCompensationStroops).toBe("1100000");

    // Attacker asset with same code but wrong issuer must be rejected
    await expect(
      catalog.selectOfferForClaim(makeSnap("USDX", Keypair.random().publicKey())),
    ).rejects.toMatchObject({ code: "ASSET_UNSUPPORTED" });

    // Daily funding cap reached must reject further quotes for that asset
    await prisma.providerAssetSupport.update({
      where: { id: supportId },
      data: { dailyFundedStroops: 500_000_000n },
    });
    await expect(
      catalog.selectOfferForClaim(makeSnap("USDX", issuerKp.publicKey())),
    ).rejects.toMatchObject({ code: "INVENTORY_INSUFFICIENT" });
    await prisma.providerAssetSupport.update({
      where: { id: supportId },
      data: { dailyFundedStroops: 0n },
    });
  });
});

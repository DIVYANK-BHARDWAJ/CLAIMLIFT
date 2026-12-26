import { Keypair } from "@stellar/stellar-sdk";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { createPrismaClient } from "@/db";
import {
  computeSpendableXlmStroops,
  mergeSupportedAssets,
  seedTestnetProvider,
  validateOnLedgerProviderInventory,
  type LedgerAccountSnapshot,
} from "../scripts/seed-testnet-provider";

const TEST_DATABASE_URL = process.env["TEST_DATABASE_URL"] ?? process.env["DATABASE_URL"];
const describeIfDb = TEST_DATABASE_URL ? describe : describe.skip;

const BASE_RESERVE = 5_000_000; // 0.5 XLM

function makeAccount(
  publicKey: string,
  options?: {
    xlmBalance?: string;
    xlmSellingLiabilities?: string;
    subentryCount?: number;
    numSponsoring?: number;
    numSponsored?: number;
    trustlines?: {
      code: string;
      issuer: string;
      balance: string;
      sellingLiabilities?: string;
      isAuthorized?: boolean;
    }[];
  },
): LedgerAccountSnapshot {
  const trustlines = options?.trustlines ?? [];
  return {
    id: publicKey,
    subentry_count: options?.subentryCount ?? trustlines.length,
    num_sponsoring: options?.numSponsoring ?? 0,
    num_sponsored: options?.numSponsored ?? 0,
    balances: [
      {
        asset_type: "native",
        balance: options?.xlmBalance ?? "100.0000000",
        selling_liabilities: options?.xlmSellingLiabilities ?? "0.0000000",
      },
      ...trustlines.map((tl) => ({
        asset_type: tl.code.length <= 4 ? "credit_alphanum4" : "credit_alphanum12",
        asset_code: tl.code,
        asset_issuer: tl.issuer,
        balance: tl.balance,
        selling_liabilities: tl.sellingLiabilities ?? "0.0000000",
        is_authorized: tl.isAuthorized ?? true,
      })),
    ],
  };
}

describe("seed-testnet-provider pure validation & asset merging", () => {
  const issuerA = Keypair.random().publicKey();
  const issuerB = Keypair.random().publicKey();
  const providerPub = Keypair.random().publicKey();

  it("merges existing and incoming assets without duplicates or data loss", () => {
    const merged = mergeSupportedAssets(
      [{ code: "TLIFT", issuer: issuerA }],
      [
        { code: "TLIFT", issuer: issuerA },
        { code: "TLIFT2", issuer: issuerB },
      ],
    );
    expect(merged).toEqual([
      { code: "TLIFT", issuer: issuerA },
      { code: "TLIFT2", issuer: issuerB },
    ]);
  });

  it("calculates spendable XLM after reserves, sponsoring, and selling liabilities", () => {
    const account = makeAccount(providerPub, {
      xlmBalance: "10.0000000",
      xlmSellingLiabilities: "2.5000000",
      subentryCount: 2,
      numSponsoring: 1,
      numSponsored: 0,
    });
    const res = computeSpendableXlmStroops(account, BASE_RESERVE);
    // (2 + 2 + 1 - 0) * 0.5 XLM = 2.5 XLM reserve + 2.5 XLM selling liabilities = 5.0 XLM locked
    expect(res.totalXlmStroops).toBe(100_000_000n);
    expect(res.minimumReserveStroops).toBe(25_000_000n);
    expect(res.sellingLiabilitiesStroops).toBe(25_000_000n);
    expect(res.spendableXlmStroops).toBe(50_000_000n);
  });

  it("rejects invalid network configurations such as MAINNET", () => {
    const account = makeAccount(providerPub, { xlmBalance: "100.0000000" });
    expect(() =>
      validateOnLedgerProviderInventory({
        network: "MAINNET",
        account,
        baseReserveInStroops: BASE_RESERVE,
        requestedInventoryStroops: 10_000_000n,
      }),
    ).toThrow(/unsupported network/i);
  });

  it("rejects missing provider accounts on Testnet", () => {
    expect(() =>
      validateOnLedgerProviderInventory({
        network: "TESTNET",
        account: null,
        baseReserveInStroops: BASE_RESERVE,
        requestedInventoryStroops: 10_000_000n,
      }),
    ).toThrow(/does not exist on Stellar Testnet/i);
  });

  it("rejects inventory exceeding spendable XLM after reserves and selling liabilities", () => {
    const account = makeAccount(providerPub, {
      xlmBalance: "10.0000000",
      xlmSellingLiabilities: "4.0000000",
      subentryCount: 2,
    });
    // Reserve = 4 * 0.5 = 2 XLM; selling liabilities = 4 XLM; spendable = 4 XLM (40_000_000)
    expect(() =>
      validateOnLedgerProviderInventory({
        network: "TESTNET",
        account,
        baseReserveInStroops: BASE_RESERVE,
        requestedInventoryStroops: 45_000_000n,
      }),
    ).toThrow(/Insufficient on-ledger spendable XLM/i);
  });

  it("rejects missing trustlines for registered assets", () => {
    const account = makeAccount(providerPub, { xlmBalance: "100.0000000" });
    expect(() =>
      validateOnLedgerProviderInventory({
        network: "TESTNET",
        account,
        baseReserveInStroops: BASE_RESERVE,
        requestedInventoryStroops: 10_000_000n,
        assetCode: "TLIFT",
        assetIssuer: issuerA,
      }),
    ).toThrow(/missing required trustline/i);
  });

  it("rejects insufficient on-ledger asset balance after selling liabilities", () => {
    const account = makeAccount(providerPub, {
      xlmBalance: "100.0000000",
      trustlines: [
        {
          code: "TLIFT",
          issuer: issuerA,
          balance: "10.0000000",
          sellingLiabilities: "6.0000000",
        },
      ],
    });
    expect(() =>
      validateOnLedgerProviderInventory({
        network: "TESTNET",
        account,
        baseReserveInStroops: BASE_RESERVE,
        requestedInventoryStroops: 10_000_000n,
        assetCode: "TLIFT",
        assetIssuer: issuerA,
        requiredAssetBalanceStroops: 50_000_000n, // only 4.0 TLIFT free
      }),
    ).toThrow(/Insufficient on-ledger TLIFT balance/i);
  });
});

describeIfDb("seed-testnet-provider PostgreSQL persistence & idempotency", () => {
  const prisma = createPrismaClient(TEST_DATABASE_URL);
  const createdPublicKeys: string[] = [];

  async function cleanupByPublicKeys(pubKeys: string[]) {
    if (pubKeys.length === 0) return;
    const providers = await prisma.provider.findMany({
      where: { publicKey: { in: pubKeys } },
      select: { id: true },
    });
    const ids = providers.map((p) => p.id);
    if (ids.length > 0) {
      await prisma.providerInventory.deleteMany({ where: { providerId: { in: ids } } });
      await prisma.provider.deleteMany({ where: { id: { in: ids } } });
    }
  }

  beforeEach(async () => {
    await cleanupByPublicKeys(createdPublicKeys);
    createdPublicKeys.length = 0;
  });

  afterAll(async () => {
    await cleanupByPublicKeys(createdPublicKeys);
    await prisma.$disconnect();
  });

  it("preserves existing assets, prevents duplicates, and supports multiple asset registration", async () => {
    const providerPub = Keypair.random().publicKey();
    createdPublicKeys.push(providerPub);
    const issuerA = Keypair.random().publicKey();
    const issuerB = Keypair.random().publicKey();
    const issuerC = Keypair.random().publicKey();

    const account = makeAccount(providerPub, {
      xlmBalance: "100.0000000",
      trustlines: [
        { code: "TLIFT", issuer: issuerA, balance: "5.0000000" },
        { code: "TLIFT2", issuer: issuerB, balance: "5.0000000" },
        { code: "USDC", issuer: issuerC, balance: "10.0000000" },
      ],
    });

    const deps = {
      prisma,
      fetchAccountAndBaseReserve: async () => ({
        account,
        baseReserveInStroops: BASE_RESERVE,
      }),
    };

    const first = await seedTestnetProvider(deps, {
      network: "TESTNET",
      providerPublicKey: providerPub,
      initialInventoryStroops: 50_000_000n,
      assetCode: "TLIFT",
      assetIssuer: issuerA,
      requiredAssetBalanceStroops: 1_000_000n,
    });
    expect(first.supportedAssets).toEqual([{ code: "TLIFT", issuer: issuerA }]);

    // Repeat with same asset -> no duplicate
    const dup = await seedTestnetProvider(deps, {
      network: "TESTNET",
      providerPublicKey: providerPub,
      initialInventoryStroops: 50_000_000n,
      assetCode: "TLIFT",
      assetIssuer: issuerA,
    });
    expect(dup.providerId).toBe(first.providerId);
    expect(dup.supportedAssets).toEqual([{ code: "TLIFT", issuer: issuerA }]);

    // Register second and third assets -> merges without overwriting
    await seedTestnetProvider(deps, {
      network: "TESTNET",
      providerPublicKey: providerPub,
      initialInventoryStroops: 50_000_000n,
      assetCode: "TLIFT2",
      assetIssuer: issuerB,
    });
    const third = await seedTestnetProvider(deps, {
      network: "TESTNET",
      providerPublicKey: providerPub,
      initialInventoryStroops: 50_000_000n,
      assetCode: "USDC",
      assetIssuer: issuerC,
    });

    expect(third.providerId).toBe(first.providerId);
    expect(third.supportedAssets).toEqual([
      { code: "TLIFT", issuer: issuerA },
      { code: "TLIFT2", issuer: issuerB },
      { code: "USDC", issuer: issuerC },
    ]);
  });

  it("handles repeated seed execution safely and validates existing available + reserved XLM", async () => {
    const providerPub = Keypair.random().publicKey();
    createdPublicKeys.push(providerPub);

    let xlmBalance = "100.0000000";
    const deps = {
      prisma,
      fetchAccountAndBaseReserve: async () => ({
        account: makeAccount(providerPub, { xlmBalance }),
        baseReserveInStroops: BASE_RESERVE,
      }),
    };

    const initial = await seedTestnetProvider(deps, {
      network: "TESTNET",
      providerPublicKey: providerPub,
      initialInventoryStroops: 50_000_000n,
    });
    expect(initial.availableAmountStroops).toBe("50000000");

    // Simulate an active reservation on the inventory
    await prisma.providerInventory.update({
      where: { id: initial.inventoryId },
      data: { reservedAmountStroops: 20_000_000n },
    });

    // Re-seed with lower requested amount keeps existing available (50M) and reserved (20M)
    const repeated = await seedTestnetProvider(deps, {
      network: "TESTNET",
      providerPublicKey: providerPub,
      initialInventoryStroops: 10_000_000n,
    });
    expect(repeated.availableAmountStroops).toBe("50000000");
    expect(repeated.reservedAmountStroops).toBe("20000000");

    // Shrink on-ledger balance below available + reserved (70M) -> must reject
    xlmBalance = "6.5000000"; // spendable = 5.5 XLM = 55_000_000 < 70_000_000
    await expect(
      seedTestnetProvider(deps, {
        network: "TESTNET",
        providerPublicKey: providerPub,
        initialInventoryStroops: 10_000_000n,
      }),
    ).rejects.toThrow(/exceeds actual on-ledger spendable XLM/i);
  });

  it("rolls back both provider and inventory writes when the transaction fails", async () => {
    const providerPub = Keypair.random().publicKey();
    createdPublicKeys.push(providerPub);

    await expect(
      seedTestnetProvider(
        {
          prisma,
          fetchAccountAndBaseReserve: async () => ({
            account: makeAccount(providerPub, { xlmBalance: "100.0000000" }),
            baseReserveInStroops: BASE_RESERVE,
          }),
          afterWriteHook: async () => {
            throw new Error("Simulated post-write failure");
          },
        },
        {
          network: "TESTNET",
          providerPublicKey: providerPub,
          initialInventoryStroops: 50_000_000n,
        },
      ),
    ).rejects.toThrow("Simulated post-write failure");

    const providerRow = await prisma.provider.findUnique({ where: { publicKey: providerPub } });
    const invCount = await prisma.providerInventory.count({
      where: { provider: { publicKey: providerPub } },
    });
    expect(providerRow).toBeNull();
    expect(invCount).toBe(0);
  });
});

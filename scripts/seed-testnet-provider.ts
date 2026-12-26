/**
 * Idempotent Stellar Testnet Provider & Inventory Seed Script.
 *
 * Usage:
 *   PROVIDER_SIGNER_SECRET_KEY=S... DATABASE_URL=postgresql://... npx tsx scripts/seed-testnet-provider.ts
 *
 * Optional env vars:
 *   CLAIMLIFT_SUPPORTED_ASSET_CODE          (default: TLIFT)
 *   CLAIMLIFT_SUPPORTED_ASSET_ISSUER        (optional G... issuer to register)
 *   CLAIMLIFT_INITIAL_INVENTORY_STROOPS     (default: 500000000 = 50 XLM)
 *   CLAIMLIFT_REQUIRED_ASSET_BALANCE_STROOPS (optional minimum asset balance check on provider account)
 *   CLAIMLIFT_AUTO_CREATE_TRUSTLINE         (default: false; if true, submits changeTrust then re-validates ledger)
 *
 * Never prints or persists secret keys. Strictly Stellar Testnet only.
 */
import { pathToFileURL } from "node:url";
import { PrismaClient } from "@prisma/client";
import {
  Asset,
  BASE_FEE,
  Horizon,
  Keypair,
  Networks,
  Operation,
  StrKey,
  TransactionBuilder,
} from "@stellar/stellar-sdk";

const TESTNET_HORIZON = "https://horizon-testnet.stellar.org";
const DEFAULT_BASE_RESERVE_STROOPS = 5_000_000;
const STROOPS_DECIMALS = 7;

export interface SupportedAssetEntry {
  readonly code: string;
  readonly issuer: string;
}

export interface LedgerBalanceEntry {
  readonly asset_type: string;
  readonly asset_code?: string | undefined;
  readonly asset_issuer?: string | undefined;
  readonly balance: string;
  readonly selling_liabilities?: string | undefined;
  readonly is_authorized?: boolean | undefined;
}

export interface LedgerAccountSnapshot {
  readonly id: string;
  readonly subentry_count: number;
  readonly num_sponsoring: number;
  readonly num_sponsored: number;
  readonly balances: readonly LedgerBalanceEntry[];
}

export interface SpendableXlmBreakdown {
  readonly totalXlmStroops: bigint;
  readonly minimumReserveStroops: bigint;
  readonly sellingLiabilitiesStroops: bigint;
  readonly spendableXlmStroops: bigint;
}

export interface SeedProviderValidationResult {
  readonly spendable: SpendableXlmBreakdown;
  readonly trustlineExists: boolean;
  readonly trustlineAuthorized: boolean | null;
  readonly availableAssetBalanceStroops: bigint | null;
}

export interface SeedTestnetProviderInput {
  readonly network: string;
  readonly providerPublicKey: string;
  readonly initialInventoryStroops: bigint;
  readonly assetCode?: string | undefined;
  readonly assetIssuer?: string | undefined;
  readonly requiredAssetBalanceStroops?: bigint | undefined;
  readonly requireTrustline?: boolean | undefined;
  readonly autoCreateTrustlineTxHash?: string | null | undefined;
}

export interface SeedTestnetProviderDeps {
  readonly prisma: PrismaClient;
  readonly fetchAccountAndBaseReserve: (publicKey: string) => Promise<{
    readonly account: LedgerAccountSnapshot | null;
    readonly baseReserveInStroops: number;
  }>;
  readonly afterWriteHook?: (() => Promise<void>) | undefined;
}

export interface SeedTestnetProviderResult {
  readonly network: "TESTNET";
  readonly providerId: string;
  readonly providerPublicKey: string;
  readonly providerStatus: string;
  readonly supportedAssets: readonly SupportedAssetEntry[];
  readonly inventoryId: string;
  readonly inventoryStatus: string;
  readonly availableAmountStroops: string;
  readonly reservedAmountStroops: string;
  readonly onLedgerSpendableXlmStroops: string;
  readonly onLedgerMinimumReserveStroops: string;
  readonly onLedgerSellingLiabilitiesStroops: string;
  readonly supportedAsset: string | null;
  readonly trustlineReady: boolean;
  readonly availableAssetBalanceStroops: string | null;
  readonly trustlineTxHash: string | null;
}

/**
 * Pure exact string-to-stroops BigInt parser (zero floating-point arithmetic).
 */
export function decimalToStroopsExact(decimalAmount: string): bigint {
  const trimmed = decimalAmount.trim();
  if (!/^\d+(?:\.\d{1,7})?$/.test(trimmed)) {
    throw new Error(`Invalid Stellar decimal amount "${decimalAmount}".`);
  }
  const [whole = "0", frac = ""] = trimmed.split(".");
  return (
    BigInt(whole) * 10n ** BigInt(STROOPS_DECIMALS) + BigInt(frac.padEnd(STROOPS_DECIMALS, "0"))
  );
}

/**
 * Merges incoming supported assets with existing persisted entries while
 * preserving existing configuration order and preventing duplicates.
 */
export function mergeSupportedAssets(
  existing: unknown,
  incoming: readonly SupportedAssetEntry[],
): SupportedAssetEntry[] {
  const seen = new Set<string>();
  const merged: SupportedAssetEntry[] = [];

  const appendIfValid = (entry: unknown) => {
    if (!entry || typeof entry !== "object") {
      return;
    }
    const candidate = entry as { code?: unknown; issuer?: unknown };
    if (typeof candidate.code !== "string" || typeof candidate.issuer !== "string") {
      return;
    }
    const code = candidate.code.trim();
    const issuer = candidate.issuer.trim();
    if (code.length === 0 || issuer.length === 0) {
      return;
    }
    const key = `${code}:${issuer}`;
    if (seen.has(key)) {
      return;
    }
    seen.add(key);
    merged.push({ code, issuer });
  };

  if (Array.isArray(existing)) {
    for (const item of existing) {
      appendIfValid(item);
    }
  }
  for (const item of incoming) {
    appendIfValid(item);
  }

  return merged;
}

/**
 * Computes exact spendable XLM on a Stellar account after minimum reserves
 * and native selling liabilities.
 */
export function computeSpendableXlmStroops(
  account: LedgerAccountSnapshot,
  baseReserveInStroops: number = DEFAULT_BASE_RESERVE_STROOPS,
): SpendableXlmBreakdown {
  if (!Number.isInteger(baseReserveInStroops) || baseReserveInStroops <= 0) {
    throw new Error("baseReserveInStroops must be a positive integer.");
  }

  const native = account.balances.find((b) => b.asset_type === "native");
  const totalXlmStroops = native ? decimalToStroopsExact(native.balance) : 0n;
  const sellingLiabilitiesStroops = native?.selling_liabilities
    ? decimalToStroopsExact(native.selling_liabilities)
    : 0n;

  const entries = BigInt(
    2 + account.subentry_count + account.num_sponsoring - account.num_sponsored,
  );
  const minimumReserveStroops = entries > 0n ? entries * BigInt(baseReserveInStroops) : 0n;
  const lockedStroops = minimumReserveStroops + sellingLiabilitiesStroops;
  const spendableXlmStroops =
    totalXlmStroops > lockedStroops ? totalXlmStroops - lockedStroops : 0n;

  return {
    totalXlmStroops,
    minimumReserveStroops,
    sellingLiabilitiesStroops,
    spendableXlmStroops,
  };
}

/**
 * Validates actual on-ledger Testnet provider account balances, reserves,
 * liabilities, trustline existence/authorization, and optional asset balance.
 */
export function validateOnLedgerProviderInventory(input: {
  readonly network: string;
  readonly account: LedgerAccountSnapshot | null;
  readonly baseReserveInStroops: number;
  readonly requestedInventoryStroops: bigint;
  readonly assetCode?: string | undefined;
  readonly assetIssuer?: string | undefined;
  readonly requiredAssetBalanceStroops?: bigint | undefined;
  readonly requireTrustline?: boolean | undefined;
}): SeedProviderValidationResult {
  if (input.network !== "TESTNET") {
    throw new Error(
      `Refusing to seed provider for unsupported network "${input.network}". Strictly Stellar TESTNET only.`,
    );
  }

  if (input.requestedInventoryStroops <= 0n) {
    throw new Error("CLAIMLIFT_INITIAL_INVENTORY_STROOPS must be greater than 0.");
  }

  if (input.account === null) {
    throw new Error(
      "Provider account does not exist on Stellar Testnet. Fund it via Friendbot before seeding inventory.",
    );
  }

  const spendable = computeSpendableXlmStroops(input.account, input.baseReserveInStroops);

  if (input.requestedInventoryStroops > spendable.spendableXlmStroops) {
    throw new Error(
      `Insufficient on-ledger spendable XLM for provider inventory: requested ${input.requestedInventoryStroops.toString()} stroops, spendable ${spendable.spendableXlmStroops.toString()} stroops (total ${spendable.totalXlmStroops.toString()}, reserve ${spendable.minimumReserveStroops.toString()}, selling liabilities ${spendable.sellingLiabilitiesStroops.toString()}).`,
    );
  }

  let trustlineExists = false;
  let trustlineAuthorized: boolean | null = null;
  let availableAssetBalanceStroops: bigint | null = null;

  if (input.assetIssuer) {
    const assetCode = (input.assetCode ?? "").trim();
    if (!assetCode) {
      throw new Error("CLAIMLIFT_SUPPORTED_ASSET_CODE is required when asset issuer is set.");
    }
    if (!StrKey.isValidEd25519PublicKey(input.assetIssuer)) {
      throw new Error("CLAIMLIFT_SUPPORTED_ASSET_ISSUER must be a valid Stellar G... public key.");
    }

    const trustline = input.account.balances.find(
      (b) =>
        b.asset_type !== "native" &&
        b.asset_code === assetCode &&
        b.asset_issuer === input.assetIssuer,
    );

    if (!trustline) {
      if (input.requireTrustline !== false) {
        throw new Error(
          `Provider account is missing required trustline for ${assetCode}:${input.assetIssuer}. Create it first or pass CLAIMLIFT_AUTO_CREATE_TRUSTLINE=true.`,
        );
      }
      return {
        spendable,
        trustlineExists: false,
        trustlineAuthorized: null,
        availableAssetBalanceStroops: null,
      };
    }

    trustlineExists = true;
    trustlineAuthorized = trustline.is_authorized ?? true;

    if (trustlineAuthorized === false) {
      throw new Error(
        `Provider trustline for ${assetCode}:${input.assetIssuer} is not authorized by the issuer.`,
      );
    }

    const totalAsset = decimalToStroopsExact(trustline.balance);
    const assetLiabilities = trustline.selling_liabilities
      ? decimalToStroopsExact(trustline.selling_liabilities)
      : 0n;
    availableAssetBalanceStroops =
      totalAsset > assetLiabilities ? totalAsset - assetLiabilities : 0n;

    if (
      input.requiredAssetBalanceStroops !== undefined &&
      availableAssetBalanceStroops < input.requiredAssetBalanceStroops
    ) {
      throw new Error(
        `Insufficient on-ledger ${assetCode} balance on provider account: required ${input.requiredAssetBalanceStroops.toString()} stroops, available ${availableAssetBalanceStroops.toString()} stroops.`,
      );
    }
  }

  return {
    spendable,
    trustlineExists,
    trustlineAuthorized,
    availableAssetBalanceStroops,
  };
}

/**
 * Registers or updates a Testnet provider and its XLM inventory atomically
 * after validating actual on-ledger Testnet state.
 */
export async function seedTestnetProvider(
  deps: SeedTestnetProviderDeps,
  input: SeedTestnetProviderInput,
): Promise<SeedTestnetProviderResult> {
  const network = input.network.trim().toUpperCase();
  if (network !== "TESTNET") {
    throw new Error("Refusing to seed provider outside Stellar TESTNET.");
  }

  if (!StrKey.isValidEd25519PublicKey(input.providerPublicKey)) {
    throw new Error("Provider public key must be a valid Stellar G... public key.");
  }

  const assetCode = input.assetCode?.trim() ?? "";
  const assetIssuer = input.assetIssuer?.trim() ?? "";
  if (assetIssuer && !StrKey.isValidEd25519PublicKey(assetIssuer)) {
    throw new Error("CLAIMLIFT_SUPPORTED_ASSET_ISSUER must be a valid Stellar G... public key.");
  }

  const { account, baseReserveInStroops } = await deps.fetchAccountAndBaseReserve(
    input.providerPublicKey,
  );

  const validation = validateOnLedgerProviderInventory({
    network,
    account,
    baseReserveInStroops,
    requestedInventoryStroops: input.initialInventoryStroops,
    assetCode: assetIssuer ? assetCode : undefined,
    assetIssuer: assetIssuer || undefined,
    requiredAssetBalanceStroops: input.requiredAssetBalanceStroops,
    requireTrustline: input.requireTrustline,
  });

  const incomingAssets: SupportedAssetEntry[] = assetIssuer
    ? [{ code: assetCode, issuer: assetIssuer }]
    : [];

  const providerIdFallback = `prov_testnet_${input.providerPublicKey.slice(0, 8).toLowerCase()}`;

  const persisted = await deps.prisma.$transaction(async (tx) => {
    const existingProvider = await tx.provider.findUnique({
      where: { publicKey: input.providerPublicKey },
    });

    const mergedAssets = mergeSupportedAssets(existingProvider?.supportedAssets, incomingAssets);
    const supportedAssetsJson = mergedAssets.map(({ code, issuer }) => ({ code, issuer }));

    const provider = existingProvider
      ? await tx.provider.update({
          where: { id: existingProvider.id },
          data: {
            network: "TESTNET",
            status: "ACTIVE",
            supportedAssets: supportedAssetsJson,
          },
        })
      : await tx.provider.create({
          data: {
            id: providerIdFallback,
            publicKey: input.providerPublicKey,
            network: "TESTNET",
            status: "ACTIVE",
            supportedAssets: supportedAssetsJson,
          },
        });

    const existingInventory = await tx.providerInventory.findFirst({
      where: {
        providerId: provider.id,
        network: "TESTNET",
        assetCode: "XLM",
        assetIssuer: null,
      },
    });

    const desiredAvailable = existingInventory
      ? existingInventory.availableAmountStroops < input.initialInventoryStroops
        ? input.initialInventoryStroops
        : existingInventory.availableAmountStroops
      : input.initialInventoryStroops;
    const existingReserved = existingInventory?.reservedAmountStroops ?? 0n;

    if (desiredAvailable + existingReserved > validation.spendable.spendableXlmStroops) {
      throw new Error(
        `Configured inventory (${desiredAvailable.toString()} available + ${existingReserved.toString()} reserved stroops) exceeds actual on-ledger spendable XLM (${validation.spendable.spendableXlmStroops.toString()} stroops).`,
      );
    }

    const inventory = existingInventory
      ? await tx.providerInventory.update({
          where: { id: existingInventory.id },
          data: {
            status: "ACTIVE",
            availableAmountStroops: desiredAvailable,
          },
        })
      : await tx.providerInventory.create({
          data: {
            id: `inv_${provider.id}_xlm`,
            providerId: provider.id,
            network: "TESTNET",
            assetCode: "XLM",
            assetIssuer: null,
            availableAmountStroops: desiredAvailable,
            reservedAmountStroops: 0n,
            minClaimAmountStroops: 1_000_000n,
            maxClaimAmountStroops: 100_000_000_000n,
            status: "ACTIVE",
          },
        });

    if (deps.afterWriteHook) {
      await deps.afterWriteHook();
    }

    return { provider, inventory, mergedAssets };
  });

  return {
    network: "TESTNET",
    providerId: persisted.provider.id,
    providerPublicKey: persisted.provider.publicKey,
    providerStatus: persisted.provider.status,
    supportedAssets: persisted.mergedAssets,
    inventoryId: persisted.inventory.id,
    inventoryStatus: persisted.inventory.status,
    availableAmountStroops: persisted.inventory.availableAmountStroops.toString(),
    reservedAmountStroops: persisted.inventory.reservedAmountStroops.toString(),
    onLedgerSpendableXlmStroops: validation.spendable.spendableXlmStroops.toString(),
    onLedgerMinimumReserveStroops: validation.spendable.minimumReserveStroops.toString(),
    onLedgerSellingLiabilitiesStroops: validation.spendable.sellingLiabilitiesStroops.toString(),
    supportedAsset: assetIssuer ? `${assetCode}:${assetIssuer}` : null,
    trustlineReady: validation.trustlineExists && validation.trustlineAuthorized !== false,
    availableAssetBalanceStroops: validation.availableAssetBalanceStroops?.toString() ?? null,
    trustlineTxHash: input.autoCreateTrustlineTxHash ?? null,
  };
}

async function fetchTestnetAccountAndReserve(publicKey: string): Promise<{
  readonly account: LedgerAccountSnapshot | null;
  readonly baseReserveInStroops: number;
}> {
  const server = new Horizon.Server(TESTNET_HORIZON);
  const ledgerPage = await server.ledgers().order("desc").limit(1).call();
  const baseReserveInStroops =
    ledgerPage.records[0]?.base_reserve_in_stroops ?? DEFAULT_BASE_RESERVE_STROOPS;

  try {
    const raw = await server.loadAccount(publicKey);
    return {
      account: {
        id: raw.accountId(),
        subentry_count: raw.subentry_count,
        num_sponsoring: raw.num_sponsoring,
        num_sponsored: raw.num_sponsored,
        balances: raw.balances.map((b) => ({
          asset_type: b.asset_type,
          asset_code: "asset_code" in b ? b.asset_code : undefined,
          asset_issuer: "asset_issuer" in b ? b.asset_issuer : undefined,
          balance: b.balance,
          selling_liabilities: "selling_liabilities" in b ? b.selling_liabilities : undefined,
          is_authorized: "is_authorized" in b ? b.is_authorized : undefined,
        })),
      },
      baseReserveInStroops,
    };
  } catch (err) {
    const status = (err as { response?: { status?: number } }).response?.status;
    if (status === 404) {
      return { account: null, baseReserveInStroops };
    }
    throw err;
  }
}

async function ensureProviderAssetTrustline(
  signer: Keypair,
  assetCode: string,
  assetIssuer: string,
): Promise<string | null> {
  const server = new Horizon.Server(TESTNET_HORIZON);
  const account = await server.loadAccount(signer.publicKey());
  const alreadyTrusted = account.balances.some(
    (b) =>
      b.asset_type !== "native" &&
      "asset_code" in b &&
      "asset_issuer" in b &&
      b.asset_code === assetCode &&
      b.asset_issuer === assetIssuer,
  );
  if (alreadyTrusted) {
    return null;
  }

  const tx = new TransactionBuilder(account, {
    fee: BASE_FEE,
    networkPassphrase: Networks.TESTNET,
  })
    .addOperation(Operation.changeTrust({ asset: new Asset(assetCode, assetIssuer) }))
    .setTimeout(60)
    .build();
  tx.sign(signer);
  const result = await server.submitTransaction(tx);
  return result.hash;
}

async function main(): Promise<void> {
  const network = (process.env["NEXT_PUBLIC_STELLAR_NETWORK"] ?? "TESTNET").trim().toUpperCase();
  if (network !== "TESTNET") {
    throw new Error("Refusing to seed provider outside Stellar TESTNET.");
  }

  const secret = process.env["PROVIDER_SIGNER_SECRET_KEY"]?.trim();
  if (!secret) {
    throw new Error(
      "PROVIDER_SIGNER_SECRET_KEY is required in the environment (place a disposable Testnet S... key in .env.local).",
    );
  }

  if (!process.env["DATABASE_URL"]?.trim()) {
    throw new Error("DATABASE_URL is required in the environment.");
  }

  const signer = Keypair.fromSecret(secret);
  const publicKey = signer.publicKey();
  const assetCode = (process.env["CLAIMLIFT_SUPPORTED_ASSET_CODE"] ?? "TLIFT").trim();
  const assetIssuer = process.env["CLAIMLIFT_SUPPORTED_ASSET_ISSUER"]?.trim();
  const initialStroops = BigInt(
    (process.env["CLAIMLIFT_INITIAL_INVENTORY_STROOPS"] ?? "500000000").trim(),
  );
  const requiredAssetRaw = process.env["CLAIMLIFT_REQUIRED_ASSET_BALANCE_STROOPS"]?.trim();
  const requiredAssetBalanceStroops = requiredAssetRaw ? BigInt(requiredAssetRaw) : undefined;
  const autoCreateTrustline =
    (process.env["CLAIMLIFT_AUTO_CREATE_TRUSTLINE"] ?? "false").trim().toLowerCase() === "true";

  if (assetIssuer && !StrKey.isValidEd25519PublicKey(assetIssuer)) {
    throw new Error("CLAIMLIFT_SUPPORTED_ASSET_ISSUER must be a valid Stellar G... public key.");
  }

  let trustlineTxHash: string | null = null;
  if (assetIssuer && autoCreateTrustline) {
    trustlineTxHash = await ensureProviderAssetTrustline(signer, assetCode, assetIssuer);
  }

  const prisma = new PrismaClient();
  try {
    const result = await seedTestnetProvider(
      {
        prisma,
        fetchAccountAndBaseReserve: fetchTestnetAccountAndReserve,
      },
      {
        network,
        providerPublicKey: publicKey,
        initialInventoryStroops: initialStroops,
        assetCode,
        assetIssuer,
        requiredAssetBalanceStroops,
        requireTrustline: Boolean(assetIssuer),
        autoCreateTrustlineTxHash: trustlineTxHash,
      },
    );

    console.log(JSON.stringify(result, null, 2));
  } finally {
    await prisma.$disconnect();
  }
}

const isDirectRun =
  typeof process.argv[1] === "string" && import.meta.url === pathToFileURL(process.argv[1]).href;

if (isDirectRun) {
  main().catch((err: unknown) => {
    console.error(err instanceof Error ? err.message : "Failed to seed Testnet provider.");
    process.exit(1);
  });
}

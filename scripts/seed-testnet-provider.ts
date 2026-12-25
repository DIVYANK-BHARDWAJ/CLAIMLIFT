/**
 * Idempotent Stellar Testnet Provider & Inventory Seed Script.
 *
 * Usage:
 *   PROVIDER_SIGNER_SECRET_KEY=S... DATABASE_URL=postgresql://... npx tsx scripts/seed-testnet-provider.ts
 *
 * Optional env vars:
 *   CLAIMLIFT_SUPPORTED_ASSET_CODE   (default: TLIFT)
 *   CLAIMLIFT_SUPPORTED_ASSET_ISSUER (optional G... issuer to register)
 *   CLAIMLIFT_INITIAL_INVENTORY_STROOPS (default: 500000000 = 50 XLM)
 *
 * Never prints or persists secret keys. Strictly Stellar Testnet only.
 */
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

async function ensureProviderAssetTrustline(
  signer: Keypair,
  assetCode: string,
  assetIssuer: string,
): Promise<{ trustlineReady: boolean; trustlineTxHash: string | null }> {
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
    return { trustlineReady: true, trustlineTxHash: null };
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
  return { trustlineReady: true, trustlineTxHash: result.hash };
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

  if (assetIssuer && !StrKey.isValidEd25519PublicKey(assetIssuer)) {
    throw new Error("CLAIMLIFT_SUPPORTED_ASSET_ISSUER must be a valid Stellar G... public key.");
  }

  const supportedAssets = assetIssuer ? [{ code: assetCode, issuer: assetIssuer }] : [];
  const prisma = new PrismaClient();

  try {
    const providerId = `prov_testnet_${publicKey.slice(0, 8).toLowerCase()}`;
    const existingProvider = await prisma.provider.findUnique({ where: { publicKey } });

    const provider = existingProvider
      ? await prisma.provider.update({
          where: { id: existingProvider.id },
          data: {
            network: "TESTNET",
            status: "ACTIVE",
            ...(supportedAssets.length > 0 ? { supportedAssets } : {}),
          },
        })
      : await prisma.provider.create({
          data: {
            id: providerId,
            publicKey,
            network: "TESTNET",
            status: "ACTIVE",
            supportedAssets,
          },
        });

    const existingInventory = await prisma.providerInventory.findFirst({
      where: {
        providerId: provider.id,
        network: "TESTNET",
        assetCode: "XLM",
        assetIssuer: null,
      },
    });

    const inventory = existingInventory
      ? await prisma.providerInventory.update({
          where: { id: existingInventory.id },
          data: {
            status: "ACTIVE",
            availableAmountStroops:
              existingInventory.availableAmountStroops < initialStroops
                ? initialStroops
                : existingInventory.availableAmountStroops,
          },
        })
      : await prisma.providerInventory.create({
          data: {
            id: `inv_${provider.id}_xlm`,
            providerId: provider.id,
            network: "TESTNET",
            assetCode: "XLM",
            assetIssuer: null,
            availableAmountStroops: initialStroops,
            reservedAmountStroops: 0n,
            minClaimAmountStroops: 1_000_000n,
            maxClaimAmountStroops: 100_000_000_000n,
            status: "ACTIVE",
          },
        });

    let trustlineStatus: { trustlineReady: boolean; trustlineTxHash: string | null } = {
      trustlineReady: false,
      trustlineTxHash: null,
    };
    if (assetIssuer) {
      trustlineStatus = await ensureProviderAssetTrustline(signer, assetCode, assetIssuer);
    }

    console.log(
      JSON.stringify(
        {
          network: "TESTNET",
          providerId: provider.id,
          providerPublicKey: provider.publicKey,
          providerStatus: provider.status,
          inventoryId: inventory.id,
          inventoryStatus: inventory.status,
          availableAmountStroops: inventory.availableAmountStroops.toString(),
          supportedAsset: assetIssuer ? `${assetCode}:${assetIssuer}` : null,
          trustlineReady: trustlineStatus.trustlineReady,
          trustlineTxHash: trustlineStatus.trustlineTxHash,
        },
        null,
        2,
      ),
    );
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((err: unknown) => {
  console.error(err instanceof Error ? err.message : "Failed to seed Testnet provider.");
  process.exit(1);
});

import { createEnvTestnetProviderSigner } from "@/core/signer/provider-signer";
import { getPrismaClient } from "@/db";
import type { ProviderAvailabilitySnapshot } from "@/domain";
import { NO_LIVE_PROVIDER_SNAPSHOT } from "@/stellar";

/**
 * Checks whether a live Testnet provider, matching signer key, and active XLM
 * inventory are currently configured in PostgreSQL. Never fabricates availability.
 */
export async function isLiveProviderConnected(): Promise<boolean> {
  try {
    const prisma = getPrismaClient();
    const signer = createEnvTestnetProviderSigner();
    const signerPub = await signer.getPublicKey();
    const provider = await prisma.provider.findUnique({ where: { publicKey: signerPub } });
    if (!provider || provider.status !== "ACTIVE" || provider.network !== "TESTNET") {
      return false;
    }
    const inv = await prisma.providerInventory.findFirst({
      where: {
        providerId: provider.id,
        network: "TESTNET",
        assetCode: "XLM",
        status: "ACTIVE",
      },
    });
    return Boolean(inv && inv.availableAmountStroops >= 5_500_000n);
  } catch {
    return false;
  }
}

/**
 * Resolves live PostgreSQL provider availability for a specific issued asset
 * during public claim inspection.
 */
export async function resolveProviderForInspection(asset: {
  readonly code: string;
  readonly issuer: string;
  readonly amountStroops: string;
}): Promise<ProviderAvailabilitySnapshot> {
  try {
    const prisma = getPrismaClient();
    const signer = createEnvTestnetProviderSigner();
    const signerPub = await signer.getPublicKey();
    const provider = await prisma.provider.findUnique({ where: { publicKey: signerPub } });
    if (!provider || provider.status !== "ACTIVE" || provider.network !== "TESTNET") {
      return NO_LIVE_PROVIDER_SNAPSHOT;
    }
    let supportsAsset = false;
    const dynamicCount = await prisma.providerAssetSupport.count({
      where: { providerId: provider.id },
    });
    if (dynamicCount > 0) {
      const support = await prisma.providerAssetSupport.findFirst({
        where: {
          providerId: provider.id,
          enabled: true,
          trustlineStatus: "VERIFIED",
          trustlineAuthorized: true,
          compensationMode: { not: "DISABLED" },
          asset: {
            network: "TESTNET",
            assetCode: asset.code,
            assetIssuer: asset.issuer,
            verificationStatus: "VERIFIED",
            riskClassification: { not: "REJECTED" },
            supportStatus: { in: ["VERIFIED_SUPPORTED", "SUPPORTED_WITH_LIMITATIONS"] },
          },
        },
        select: { id: true },
      });
      supportsAsset = Boolean(support);
    } else if (process.env["NODE_ENV"] === "test") {
      const supported = Array.isArray(provider.supportedAssets)
        ? (provider.supportedAssets as { code?: string; issuer?: string }[])
        : [];
      supportsAsset = supported.some((a) => a.code === asset.code && a.issuer === asset.issuer);
    }
    const inv = await prisma.providerInventory.findFirst({
      where: {
        providerId: provider.id,
        network: "TESTNET",
        assetCode: "XLM",
        status: "ACTIVE",
      },
    });
    if (!inv) {
      return {
        ...NO_LIVE_PROVIDER_SNAPSHOT,
        available: true,
        providerId: provider.id,
        supportsAsset,
      };
    }
    const amt = BigInt(asset.amountStroops);
    const hasSufficientInventory = inv.availableAmountStroops >= 5_500_000n;
    return {
      available: true,
      providerId: provider.id,
      supportsAsset,
      hasSufficientInventory,
      minClaimAmountStroops: inv.minClaimAmountStroops.toString(),
      maxClaimAmountStroops: inv.maxClaimAmountStroops.toString(),
      xlmFundingStroops: amt >= 0n ? "5500000" : null,
      quotePolicyVersion: "claimlift-policy-v2.0.0",
    };
  } catch {
    return NO_LIVE_PROVIDER_SNAPSHOT;
  }
}

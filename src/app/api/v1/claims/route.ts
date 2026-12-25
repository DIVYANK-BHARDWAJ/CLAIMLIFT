import { NextResponse, type NextRequest } from "next/server";
import { enforceRateLimit } from "@/core";
import { createEnvTestnetProviderSigner } from "@/core/signer/provider-signer";
import { createPostgresProviderCatalog, getPrismaClient } from "@/db";
import { inspectAccountClaims, NO_LIVE_PROVIDER_SNAPSHOT } from "@/stellar";
import { mapInspectionErrorToResponse } from "./error-response";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  try {
    await enforceRateLimit(request, { category: "PUBLIC_INSPECT" });
    const accountId = request.nextUrl.searchParams.get("accountId")?.trim() ?? "";

    if (accountId.length === 0) {
      return NextResponse.json(
        {
          error: {
            code: "MISSING_ACCOUNT_ID",
            message: "Query parameter 'accountId' is required (Stellar Testnet G... public key).",
            retryable: false,
          },
        },
        { status: 400 },
      );
    }

    const result = await inspectAccountClaims(accountId, {
      resolveProvider: async ({ code, issuer, amountStroops }) => {
        try {
          const prisma = getPrismaClient();
          const signer = createEnvTestnetProviderSigner();
          const signerPub = await signer.getPublicKey();
          const provider = await prisma.provider.findUnique({ where: { publicKey: signerPub } });
          if (!provider || provider.status !== "ACTIVE" || provider.network !== "TESTNET") {
            return NO_LIVE_PROVIDER_SNAPSHOT;
          }
          const supported = Array.isArray(provider.supportedAssets)
            ? (provider.supportedAssets as { code?: string; issuer?: string }[])
            : [];
          const supportsAsset = supported.some((a) => a.code === code && a.issuer === issuer);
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
          const amt = BigInt(amountStroops);
          const hasSufficientInventory = inv.availableAmountStroops >= 5_500_000n;
          void createPostgresProviderCatalog;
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
      },
    });
    return NextResponse.json(result, { status: 200 });
  } catch (error) {
    return mapInspectionErrorToResponse(error);
  }
}

import { NextResponse, type NextRequest } from "next/server";
import { Asset, BASE_FEE, Operation, StrKey, TransactionBuilder } from "@stellar/stellar-sdk";
import {
  CoreOrchestrationError,
  enforceRateLimit,
  requireCsrfProtection,
  requireProviderAuth,
  requireTrustedOrigin,
} from "@/core";
import { createEnvTestnetProviderSigner } from "@/core/signer/provider-signer";
import { getPrismaClient } from "@/db";
import { createTestnetHorizonClient, TESTNET_PASSPHRASE } from "@/stellar";
import { mapOrchestrationError, parseStrictJsonObject } from "../../error-response";

export const dynamic = "force-dynamic";

const MAX_SUPPORTED_ASSETS_PER_PROVIDER = 20;

function parsePositiveStroops(raw: unknown, fallback: string, fieldName: string): bigint {
  const str = typeof raw === "string" ? raw.trim() : fallback;
  if (!/^\d+$/.test(str)) {
    throw new CoreOrchestrationError(
      "INVALID_REQUEST",
      `Field '${fieldName}' must be a positive integer stroops string.`,
      { httpStatus: 400 },
    );
  }
  const value = BigInt(str);
  if (value <= 0n) {
    throw new CoreOrchestrationError(
      "INVALID_REQUEST",
      `Field '${fieldName}' must be greater than zero stroops.`,
      { httpStatus: 400 },
    );
  }
  return value;
}

export async function GET(request: NextRequest) {
  try {
    const session = await requireProviderAuth(request);
    await enforceRateLimit(request, { category: "ATTEMPT_MUTATION", session });

    const prisma = getPrismaClient();
    const provider = await prisma.provider.findUnique({
      where: { publicKey: session.publicKey },
      include: {
        assetSupports: {
          include: { asset: true },
          orderBy: { updatedAt: "desc" },
        },
      },
    });

    if (!provider) {
      return NextResponse.json({ providerId: null, assets: [] }, { status: 200 });
    }

    return NextResponse.json(
      {
        providerId: provider.id,
        providerPublicKey: provider.publicKey,
        assets: provider.assetSupports.map((s) => ({
          id: s.id,
          assetCode: s.asset.assetCode,
          assetIssuer: s.asset.assetIssuer,
          supportStatus: s.asset.supportStatus,
          compensationMode: s.compensationMode,
          minCompensationStroops: s.minCompensationStroops.toString(),
          maxExposureStroops: s.maxExposureStroops.toString(),
          maxSingleFundingStroops: s.maxSingleFundingStroops.toString(),
          dailyFundingCapStroops: s.dailyFundingCapStroops.toString(),
          trustlineStatus: s.trustlineStatus,
          trustlineAuthorized: s.trustlineAuthorized,
          enabled: s.enabled,
          lastOnChainVerifiedAt: s.lastOnChainVerifiedAt?.toISOString() ?? null,
        })),
      },
      { status: 200 },
    );
  } catch (error) {
    return mapOrchestrationError(error);
  }
}

/**
 * Secure operator-only endpoint to dynamically verify, onboard, and enable/disable
 * a Stellar Testnet issued asset in AssetRegistry + ProviderAssetSupport without restarting.
 */
export async function POST(request: NextRequest) {
  try {
    requireTrustedOrigin(request);
    const session = await requireProviderAuth(request);
    requireCsrfProtection(request, session);
    await enforceRateLimit(request, { category: "ATTEMPT_MUTATION", session });

    const body = await parseStrictJsonObject(request, [
      "assetCode",
      "assetIssuer",
      "minCompensationStroops",
      "maxExposureStroops",
      "maxSingleFundingStroops",
      "dailyFundingCapStroops",
      "establishTrustline",
      "enabled",
    ]);
    if (body instanceof NextResponse) return body;

    const assetCode = typeof body["assetCode"] === "string" ? body["assetCode"].trim() : "";
    const assetIssuer = typeof body["assetIssuer"] === "string" ? body["assetIssuer"].trim() : "";
    const establishTrustline = body["establishTrustline"] === true;
    const enabled = body["enabled"] !== false;

    if (!assetCode || assetCode.length > 12 || !StrKey.isValidEd25519PublicKey(assetIssuer)) {
      throw new CoreOrchestrationError(
        "INVALID_REQUEST",
        "Valid 'assetCode' (1-12 chars) and 'assetIssuer' (G... public key) are required.",
        { httpStatus: 400 },
      );
    }

    const prisma = getPrismaClient();
    const provider = await prisma.provider.findUnique({ where: { publicKey: session.publicKey } });
    if (!provider || provider.network !== "TESTNET" || provider.status !== "ACTIVE") {
      throw new CoreOrchestrationError(
        "PROVIDER_UNAVAILABLE",
        "Active Testnet provider record not found for authenticated provider key.",
        { httpStatus: 404 },
      );
    }

    const currentCount = await prisma.providerAssetSupport.count({
      where: { providerId: provider.id, enabled: true },
    });
    if (enabled && currentCount >= MAX_SUPPORTED_ASSETS_PER_PROVIDER) {
      throw new CoreOrchestrationError(
        "INVALID_REQUEST",
        `Provider cannot exceed ${MAX_SUPPORTED_ASSETS_PER_PROVIDER} enabled assets.`,
        { httpStatus: 409 },
      );
    }

    const client = createTestnetHorizonClient();
    const [horizonAsset, providerAccount] = await Promise.all([
      client.fetchAsset(assetCode, assetIssuer),
      client.fetchAccount(provider.publicKey),
    ]);

    if (!providerAccount) {
      throw new CoreOrchestrationError(
        "PROVIDER_UNAVAILABLE",
        "Provider account does not exist on Stellar Testnet.",
        { httpStatus: 503 },
      );
    }

    let trustline = providerAccount.balances.find(
      (b) => b.asset_code === assetCode && b.asset_issuer === assetIssuer,
    );

    if (!trustline && establishTrustline) {
      const signer = createEnvTestnetProviderSigner();
      const signerPub = await signer.getPublicKey();
      if (signerPub !== provider.publicKey) {
        throw new CoreOrchestrationError(
          "FORBIDDEN",
          "Configured signer does not match provider.",
          {
            httpStatus: 403,
          },
        );
      }

      const { Account } = await import("@stellar/stellar-sdk");
      const acc = new Account(provider.publicKey, providerAccount.sequence);
      const tx = new TransactionBuilder(acc, {
        fee: String(BASE_FEE),
        networkPassphrase: TESTNET_PASSPHRASE,
      })
        .addOperation(Operation.changeTrust({ asset: new Asset(assetCode, assetIssuer) }))
        .setTimeout(60)
        .build();

      const signedXdr = await signer.signVerifiedTransaction(tx.toXDR(), TESTNET_PASSPHRASE);
      const horizonRes = await fetch(`${client.config.horizonUrl}/transactions`, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ tx: signedXdr }),
      });
      if (!horizonRes.ok) {
        throw new CoreOrchestrationError(
          "PROVIDER_UNAVAILABLE",
          "Failed to establish provider trustline on Stellar Testnet.",
          { httpStatus: 503, retryable: true },
        );
      }
      const refreshed = await client.fetchAccount(provider.publicKey);
      trustline = refreshed?.balances.find(
        (b) => b.asset_code === assetCode && b.asset_issuer === assetIssuer,
      );
    }

    const trustlineStatus = !trustline
      ? "MISSING"
      : trustline.is_authorized === false
        ? "UNAUTHORIZED"
        : "VERIFIED";
    const trustlineAuthorized = Boolean(trustline && trustline.is_authorized !== false);

    const minCompensationStroops = parsePositiveStroops(
      body["minCompensationStroops"],
      "1100000",
      "minCompensationStroops",
    );
    const maxExposureStroops = parsePositiveStroops(
      body["maxExposureStroops"],
      "500000000",
      "maxExposureStroops",
    );
    const maxSingleFundingStroops = parsePositiveStroops(
      body["maxSingleFundingStroops"],
      "10000000",
      "maxSingleFundingStroops",
    );
    const dailyFundingCapStroops = parsePositiveStroops(
      body["dailyFundingCapStroops"],
      "500000000",
      "dailyFundingCapStroops",
    );

    const now = new Date();
    const assetId = `TESTNET:${assetCode}:${assetIssuer}`;
    const supportId = `pas_${provider.id}_${assetCode}_${assetIssuer.slice(0, 8)}`;

    await prisma.$transaction(async (tx) => {
      await tx.assetRegistry.upsert({
        where: { id: assetId },
        create: {
          id: assetId,
          network: "TESTNET",
          assetType: assetCode.length <= 4 ? "credit_alphanum4" : "credit_alphanum12",
          assetCode,
          assetIssuer,
          verificationStatus: "VERIFIED",
          riskClassification: "LOW",
          supportStatus: "SUPPORTED_WITH_LIMITATIONS",
          authRequired: horizonAsset?.flags.auth_required ?? false,
          authRevocable: horizonAsset?.flags.auth_revocable ?? false,
          authClawbackEnabled: horizonAsset?.flags.auth_clawback_enabled ?? false,
          pricingSource: "DEMO_FIXED_POLICY",
          lastVerifiedAt: now,
        },
        update: {
          verificationStatus: "VERIFIED",
          supportStatus: "SUPPORTED_WITH_LIMITATIONS",
          authRequired: horizonAsset?.flags.auth_required ?? false,
          authRevocable: horizonAsset?.flags.auth_revocable ?? false,
          authClawbackEnabled: horizonAsset?.flags.auth_clawback_enabled ?? false,
          lastVerifiedAt: now,
        },
      });

      await tx.providerAssetSupport.upsert({
        where: { id: supportId },
        create: {
          id: supportId,
          providerId: provider.id,
          assetId,
          compensationMode: "FIXED_STROOPS",
          minCompensationStroops,
          maxExposureStroops,
          maxSingleFundingStroops,
          dailyFundingCapStroops,
          trustlineStatus,
          trustlineAuthorized,
          enabled: enabled && trustlineStatus === "VERIFIED",
          lastOnChainVerifiedAt: now,
        },
        update: {
          trustlineStatus,
          trustlineAuthorized,
          enabled: enabled && trustlineStatus === "VERIFIED",
          lastOnChainVerifiedAt: now,
        },
      });

      await tx.auditLog.create({
        data: {
          actorType: "PROVIDER",
          actorId: provider.id,
          action: "PROVIDER_ASSET_ONBOARDED",
          resourceType: "PROVIDER_ASSET_SUPPORT",
          resourceId: supportId,
          safeMetadata: { assetCode, assetIssuer, trustlineStatus, enabled },
        },
      });
    });

    return NextResponse.json(
      {
        assetId,
        supportId,
        assetCode,
        assetIssuer,
        trustlineStatus,
        trustlineAuthorized,
        enabled: enabled && trustlineStatus === "VERIFIED",
      },
      { status: 200 },
    );
  } catch (error) {
    return mapOrchestrationError(error);
  }
}

import { createHash } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import {
  Account,
  Asset,
  BASE_FEE,
  Claimant,
  Horizon,
  Keypair,
  Operation,
  TransactionBuilder,
} from "@stellar/stellar-sdk";
import {
  CoreOrchestrationError,
  enforceRateLimit,
  extractClientIp,
  requireCsrfProtection,
  requireRecipientAuth,
  requireTrustedOrigin,
} from "@/core";
import { getPrismaClient } from "@/db";
import { TESTNET_HORIZON_URL, TESTNET_PASSPHRASE } from "@/stellar";
import { mapOrchestrationError } from "../../error-response";

export const dynamic = "force-dynamic";

const MAX_GRANTS_PER_WALLET_24H = 2;
const MAX_GRANTS_PER_IP_24H = 5;
const MAX_GLOBAL_GRANTS_24H = 50;
const DEMO_AMOUNT_DECIMAL = "100.0000000";
const DEMO_AMOUNT_STROOPS = 1_000_000_000n;

/**
 * Optional, abuse-prevented Guided Testnet Judge Demo endpoint.
 * Reuses a single operator-configured Testnet demonstration asset (DEMO_ISSUER_SECRET_KEY +
 * DEMO_ASSET_CODE) to create an actual on-chain claimable balance for an authenticated judge wallet.
 * Never exposes private keys or acts as an unrestricted XLM faucet.
 */
export async function POST(request: NextRequest) {
  try {
    requireTrustedOrigin(request);
    const session = await requireRecipientAuth(request);
    requireCsrfProtection(request, session);
    await enforceRateLimit(request, { category: "PUBLIC_INSPECT", session });

    if (process.env["NEXT_PUBLIC_STELLAR_NETWORK"] !== "TESTNET") {
      throw new CoreOrchestrationError(
        "FORBIDDEN",
        "Demonstration grants are strictly restricted to Stellar Testnet.",
        { httpStatus: 403 },
      );
    }

    if (process.env["DEMO_CLAIM_ENABLED"] === "false") {
      throw new CoreOrchestrationError(
        "QUOTES_DISABLED",
        "The optional Testnet demonstration faucet is currently disabled by operator policy.",
        { httpStatus: 503, retryable: true },
      );
    }

    const demoIssuerSecret = process.env["DEMO_ISSUER_SECRET_KEY"]?.trim();
    const demoAssetCode = (process.env["DEMO_ASSET_CODE"] ?? "CLDEMO").trim();
    if (!demoIssuerSecret) {
      throw new CoreOrchestrationError(
        "PROVIDER_UNAVAILABLE",
        "Optional Testnet demo issuer is not configured on this instance. Inspect an existing Testnet claimable balance or view the verified historical receipt.",
        { httpStatus: 503, retryable: false },
      );
    }

    const issuerKp = Keypair.fromSecret(demoIssuerSecret);
    const prisma = getPrismaClient();
    const since = new Date(Date.now() - 86_400_000);
    const ipHash = createHash("sha256")
      .update(extractClientIp(request))
      .digest("hex")
      .slice(0, 24);

    const [walletCount, ipCount, globalCount] = await Promise.all([
      prisma.demoClaimGrant.count({
        where: { recipientPublicKey: session.publicKey, createdAt: { gte: since } },
      }),
      prisma.demoClaimGrant.count({
        where: { ipHash, createdAt: { gte: since } },
      }),
      prisma.demoClaimGrant.count({
        where: { createdAt: { gte: since } },
      }),
    ]);

    if (walletCount >= MAX_GRANTS_PER_WALLET_24H) {
      throw new CoreOrchestrationError(
        "RATE_LIMITED",
        "Demo claim limit reached for this wallet in the last 24 hours.",
        { httpStatus: 429, retryAfterSeconds: 3600 },
      );
    }
    if (ipCount >= MAX_GRANTS_PER_IP_24H || globalCount >= MAX_GLOBAL_GRANTS_24H) {
      throw new CoreOrchestrationError(
        "RATE_LIMITED",
        "Daily Testnet demonstration budget reached. Please try again later.",
        { httpStatus: 429, retryAfterSeconds: 3600 },
      );
    }

    const server = new Horizon.Server(TESTNET_HORIZON_URL);
    const issuerAccount = await server.loadAccount(issuerKp.publicKey());
    const asset = new Asset(demoAssetCode, issuerKp.publicKey());

    const tx = new TransactionBuilder(new Account(issuerAccount.accountId(), issuerAccount.sequence), {
      fee: String(BASE_FEE),
      networkPassphrase: TESTNET_PASSPHRASE,
    })
      .addOperation(
        Operation.createClaimableBalance({
          asset,
          amount: DEMO_AMOUNT_DECIMAL,
          claimants: [new Claimant(session.publicKey, Claimant.predicateUnconditional())],
        }),
      )
      .setTimeout(60)
      .build();
    tx.sign(issuerKp);

    const submitRes = await server.submitTransaction(tx);
    const claimsRes = await server
      .claimableBalances()
      .claimant(session.publicKey)
      .asset(asset)
      .limit(5)
      .call();
    const createdBalanceId = claimsRes.records[0]?.id ?? `cb_${submitRes.hash.slice(0, 24)}`;

    await prisma.demoClaimGrant.create({
      data: {
        recipientPublicKey: session.publicKey,
        ipHash,
        network: "TESTNET",
        assetCode: demoAssetCode,
        assetIssuer: issuerKp.publicKey(),
        balanceId: createdBalanceId,
        txHash: submitRes.hash,
        amountStroops: DEMO_AMOUNT_STROOPS,
        status: "CREATED",
      },
    });

    await prisma.auditLog.create({
      data: {
        actorType: "RECIPIENT",
        actorId: session.publicKey,
        action: "DEMO_CLAIM_CREATED",
        resourceType: "DEMO_CLAIM_GRANT",
        resourceId: createdBalanceId,
        safeMetadata: { assetCode: demoAssetCode, txHash: submitRes.hash },
      },
    });

    return NextResponse.json(
      {
        network: "TESTNET",
        assetCode: demoAssetCode,
        assetIssuer: issuerKp.publicKey(),
        amount: DEMO_AMOUNT_DECIMAL,
        balanceId: createdBalanceId,
        txHash: submitRes.hash,
      },
      { status: 201 },
    );
  } catch (error) {
    return mapOrchestrationError(error);
  }
}

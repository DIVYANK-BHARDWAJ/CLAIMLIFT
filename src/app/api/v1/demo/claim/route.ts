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
import {
  DEMO_GRANT_ACTIVE_STATUSES,
  executeGuardedDemoClaimWithInput,
  type DemoClaimReservationPort,
} from "@/core/demo-claim-guard";
import { getPrismaClient } from "@/db";
import { TESTNET_HORIZON_URL, TESTNET_PASSPHRASE } from "@/stellar";
import { mapOrchestrationError } from "../../error-response";

export const dynamic = "force-dynamic";

const DEMO_AMOUNT_DECIMAL = "100.0000000";
const DEMO_AMOUNT_STROOPS = 1_000_000_000n;
const DEMO_LOCK_KEY = "claimlift:demo_claim_global";

function createPrismaDemoReservationStore(): DemoClaimReservationPort {
  const prisma = getPrismaClient();

  return {
    async reserveSlot(input) {
      return prisma.$transaction(async (tx) => {
        // Serialize concurrent demo-claim reservations globally across serverless instances.
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${DEMO_LOCK_KEY}))`;

        const activeStatuses = [...DEMO_GRANT_ACTIVE_STATUSES];
        const [walletCount, ipCount, globalCount] = await Promise.all([
          tx.demoClaimGrant.count({
            where: {
              recipientPublicKey: input.recipientPublicKey,
              createdAt: { gte: input.since },
              status: { in: activeStatuses },
            },
          }),
          tx.demoClaimGrant.count({
            where: {
              ipHash: input.ipHash,
              createdAt: { gte: input.since },
              status: { in: activeStatuses },
            },
          }),
          tx.demoClaimGrant.count({
            where: {
              createdAt: { gte: input.since },
              status: { in: activeStatuses },
            },
          }),
        ]);

        if (walletCount >= input.limits.perWallet) {
          throw new CoreOrchestrationError(
            "RATE_LIMITED",
            "Demo claim limit reached for this wallet in the last 24 hours.",
            { httpStatus: 429, retryAfterSeconds: 3600 },
          );
        }
        if (ipCount >= input.limits.perIp || globalCount >= input.limits.global) {
          throw new CoreOrchestrationError(
            "RATE_LIMITED",
            "Daily Testnet demonstration budget reached. Please try again later.",
            { httpStatus: 429, retryAfterSeconds: 3600 },
          );
        }

        const reserved = await tx.demoClaimGrant.create({
          data: {
            id: input.reservationId,
            recipientPublicKey: input.recipientPublicKey,
            ipHash: input.ipHash,
            network: "TESTNET",
            assetCode: input.assetCode,
            assetIssuer: input.assetIssuer,
            balanceId: `pending_${input.reservationId}`,
            txHash: `pending_${input.reservationId}`,
            amountStroops: input.amountStroops,
            status: "RESERVED",
          },
          select: { id: true },
        });

        return reserved;
      });
    },

    async recordExpectedTxHash(reservationId, txHash) {
      await prisma.demoClaimGrant.update({
        where: { id: reservationId },
        data: { txHash },
      });
    },

    async markCreated(reservationId, balanceId, txHash) {
      await prisma.$transaction([
        prisma.demoClaimGrant.update({
          where: { id: reservationId },
          data: { balanceId, txHash, status: "CREATED" },
        }),
        prisma.auditLog.create({
          data: {
            actorType: "SYSTEM",
            action: "DEMO_CLAIM_CREATED",
            resourceType: "DEMO_CLAIM_GRANT",
            resourceId: balanceId,
            safeMetadata: { reservationId, txHash },
          },
        }),
      ]);
    },

    async markFailed(reservationId) {
      await prisma.demoClaimGrant.update({
        where: { id: reservationId },
        data: { status: "FAILED" },
      });
    },

    async markUnknown(reservationId, txHash) {
      await prisma.demoClaimGrant.update({
        where: { id: reservationId },
        data: { status: "UNKNOWN", ...(txHash ? { txHash } : {}) },
      });
    },
  };
}

/**
 * Optional, concurrency-safe Guided Testnet Judge Demo endpoint.
 * Uses PostgreSQL advisory locking (`pg_advisory_xact_lock`) + two-phase RESERVED
 * slot tracking so concurrent requests cannot bypass 24h quotas or mint twice.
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

    if (process.env["DEMO_CLAIM_ENABLED"]?.trim().toLowerCase() !== "true") {
      throw new CoreOrchestrationError(
        "QUOTES_DISABLED",
        "The optional Testnet demonstration faucet is currently disabled by operator policy.",
        { httpStatus: 503, retryable: true },
      );
    }

    const rawDemoIssuerSecret = process.env["DEMO_ISSUER_SECRET_KEY"];
    const demoIssuerSecret = rawDemoIssuerSecret?.trim().replace(/^["']|["']$/g, "");
    const demoAssetCode = (process.env["DEMO_ASSET_CODE"] ?? "CLDEMO")
      .trim()
      .replace(/^["']|["']$/g, "");
    if (!demoIssuerSecret) {
      throw new CoreOrchestrationError(
        "PROVIDER_UNAVAILABLE",
        "Optional Testnet demo issuer is not configured on this instance. Inspect an existing Testnet claimable balance or view the verified historical receipt.",
        { httpStatus: 503, retryable: false },
      );
    }

    let issuerKp: Keypair;
    try {
      issuerKp = Keypair.fromSecret(demoIssuerSecret);
    } catch {
      throw new CoreOrchestrationError(
        "PROVIDER_UNAVAILABLE",
        "DEMO_ISSUER_SECRET_KEY is malformed (check for quotes or whitespace in environment variables).",
        { httpStatus: 503, retryable: false },
      );
    }
    const ipHash = createHash("sha256").update(extractClientIp(request)).digest("hex").slice(0, 24);
    const store = createPrismaDemoReservationStore();

    const result = await executeGuardedDemoClaimWithInput(
      {
        store,
        prepareTransaction: async () => {
          const server = new Horizon.Server(TESTNET_HORIZON_URL);
          const issuerAccount = await server.loadAccount(issuerKp.publicKey());
          const asset = new Asset(demoAssetCode, issuerKp.publicKey());

          const tx = new TransactionBuilder(
            new Account(issuerAccount.accountId(), issuerAccount.sequence),
            {
              fee: String(BASE_FEE),
              networkPassphrase: TESTNET_PASSPHRASE,
            },
          )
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
          const expectedTxHash = Buffer.from(tx.hash()).toString("hex");

          return {
            expectedTxHash,
            submit: async () => {
              try {
                const submitRes = await server.submitTransaction(tx);
                const claimsRes = await server
                  .claimableBalances()
                  .claimant(session.publicKey)
                  .asset(asset)
                  .limit(5)
                  .call();
                const createdBalanceId =
                  claimsRes.records[0]?.id ?? `cb_${submitRes.hash.slice(0, 24)}`;
                return {
                  outcome: "SUBMITTED" as const,
                  txHash: submitRes.hash,
                  balanceId: createdBalanceId,
                };
              } catch (err) {
                const status =
                  typeof err === "object" && err !== null
                    ? (err as { response?: { status?: unknown } }).response?.status
                    : undefined;
                if (status === 400) {
                  return {
                    outcome: "REJECTED" as const,
                    errorMessage: err instanceof Error ? err.message : "Transaction rejected.",
                  };
                }
                return {
                  outcome: "TIMEOUT" as const,
                  txHash: expectedTxHash,
                  errorMessage:
                    err instanceof Error ? err.message : "Transaction submission timed out.",
                };
              }
            },
          };
        },
      },
      {
        recipientPublicKey: session.publicKey,
        ipHash,
        assetCode: demoAssetCode,
        assetIssuer: issuerKp.publicKey(),
        amountDecimal: DEMO_AMOUNT_DECIMAL,
        amountStroops: DEMO_AMOUNT_STROOPS,
      },
    );

    return NextResponse.json(
      {
        network: "TESTNET",
        status: result.status,
        assetCode: result.assetCode,
        assetIssuer: result.assetIssuer,
        amount: result.amount,
        balanceId: result.balanceId,
        txHash: result.txHash,
        message: result.message,
      },
      { status: result.httpStatus },
    );
  } catch (error) {
    return mapOrchestrationError(error);
  }
}

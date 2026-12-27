import { createHash, randomUUID } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import {
  CoreOrchestrationError,
  enforceRateLimit,
  requireCsrfProtection,
  requireRecipientAuth,
  requireTrustedOrigin,
} from "@/core";
import { createPostgresRepositories, getPrismaClient } from "@/db";
import {
  buildSelfRecoveryTransaction,
  createTestnetHorizonClient,
  normalizeAccountSummary,
  parseHorizonAssetString,
} from "@/stellar";
import { mapOrchestrationError, parseStrictJsonObject } from "../../error-response";

export const dynamic = "force-dynamic";

/**
 * Builds an unsigned Route A (Direct Claim, 1 op) or Route B (Self-Funded Trustline + Claim, 2 ops)
 * Stellar Testnet transaction and persists a durable DRAFTED Attempt bound to the recipient,
 * claimable balance, txBodyHash, and expectedTxHash. Zero provider fees.
 */
export async function POST(request: NextRequest) {
  try {
    requireTrustedOrigin(request);
    const session = await requireRecipientAuth(request);
    requireCsrfProtection(request, session);
    await enforceRateLimit(request, { category: "ATTEMPT_MUTATION", session });

    const body = await parseStrictJsonObject(request, ["balanceId", "idempotencyKey"]);
    if (body instanceof NextResponse) return body;

    const balanceId = typeof body["balanceId"] === "string" ? body["balanceId"].trim() : "";
    const idempotencyKey =
      typeof body["idempotencyKey"] === "string" && body["idempotencyKey"].trim().length > 0
        ? body["idempotencyKey"].trim()
        : `self_${balanceId}_${session.sessionId}`;

    if (!balanceId) {
      throw new CoreOrchestrationError("INVALID_REQUEST", "Field 'balanceId' is required.", {
        httpStatus: 400,
      });
    }

    const prisma = getPrismaClient();
    const repos = createPostgresRepositories(prisma);
    const requestBodyDigest = createHash("sha256")
      .update(JSON.stringify({ balanceId, recipient: session.publicKey }))
      .digest("hex");

    const existingIdem = await repos.idempotencyStore.get(
      session.sessionId,
      "POST /api/v1/claims/self-recovery-draft",
      idempotencyKey,
    );
    if (existingIdem) {
      if (existingIdem.requestBodyDigest !== requestBodyDigest) {
        throw new CoreOrchestrationError(
          "IDEMPOTENCY_CONFLICT",
          "Idempotency key reused with different parameters.",
          { httpStatus: 409 },
        );
      }
      const existingAttempt = await repos.attemptRepo.getById(existingIdem.attemptId);
      if (existingAttempt && existingAttempt.draftTxXdr) {
        return NextResponse.json(
          {
            attemptId: existingAttempt.attemptId,
            route: existingAttempt.recoveryRoute ?? "DIRECT_CLAIM",
            xdr: existingAttempt.draftTxXdr,
            txHashHex: existingAttempt.expectedTxHash,
            status: existingAttempt.status,
          },
          { status: 200 },
        );
      }
    }

    const client = createTestnetHorizonClient();
    const [ledger, rawAccount, rawClaim] = await Promise.all([
      client.fetchLatestLedger(),
      client.fetchAccount(session.publicKey),
      client.fetchClaimableBalanceById(balanceId),
    ]);

    if (!rawAccount) {
      throw new CoreOrchestrationError(
        "NOT_ELIGIBLE",
        "Recipient account does not exist on Stellar Testnet.",
        { httpStatus: 409 },
      );
    }

    if (!rawClaim) {
      throw new CoreOrchestrationError(
        "RESOURCE_NOT_FOUND",
        "Claimable balance was not found on Stellar Testnet.",
        { httpStatus: 404 },
      );
    }

    const isClaimant = rawClaim.claimants.some((c) => c.destination === session.publicKey);
    if (!isClaimant) {
      throw new CoreOrchestrationError(
        "FORBIDDEN",
        "Authenticated wallet is not a claimant on this balance.",
        { httpStatus: 403 },
      );
    }

    const parsedAsset = parseHorizonAssetString(rawClaim.asset);
    const normalizedAccount = normalizeAccountSummary(session.publicKey, rawAccount, ledger);
    const existingBalance = parsedAsset.isNative
      ? rawAccount.balances.find((b) => b.asset_type === "native")
      : rawAccount.balances.find(
          (b) => b.asset_code === parsedAsset.code && b.asset_issuer === parsedAsset.issuer,
        );

    const hasTrustline = parsedAsset.isNative || Boolean(existingBalance);
    if (!parsedAsset.isNative && existingBalance && existingBalance.is_authorized === false) {
      throw new CoreOrchestrationError(
        "NOT_ELIGIBLE",
        "Recipient trustline exists but is not authorized by the issuer.",
        { httpStatus: 409 },
      );
    }

    const includeTrustline = !parsedAsset.isNative && !hasTrustline;
    const spendable = BigInt(normalizedAccount.spendableXlmStroops);
    const requiredSelfXlm = includeTrustline
      ? BigInt(ledger.baseReserveInStroops) + BigInt(ledger.baseFeeInStroops) * 2n
      : BigInt(ledger.baseFeeInStroops);

    if (spendable < requiredSelfXlm) {
      throw new CoreOrchestrationError(
        "NOT_ELIGIBLE",
        "Insufficient spendable XLM for self-funded recovery; use a provider-funded route if supported.",
        { httpStatus: 409 },
      );
    }

    const built = buildSelfRecoveryTransaction({
      recipientPublicKey: session.publicKey,
      recipientSequence: rawAccount.sequence,
      balanceId,
      assetCode: parsedAsset.code,
      assetIssuer: parsedAsset.issuer,
      isNativeAsset: parsedAsset.isNative,
      includeTrustline,
      baseFeeStroops: String(ledger.baseFeeInStroops),
    });

    const nowIso = new Date().toISOString();
    const attemptId = `att_${randomUUID()}`;
    const txBodyHash = createHash("sha256").update(built.xdr).digest("hex");

    await repos.attemptRepo.create({
      attemptId,
      sessionId: session.sessionId,
      quoteId: null,
      recoveryRoute: built.route,
      recipientPublicKey: session.publicKey,
      balanceId,
      asset: { code: parsedAsset.code, issuer: parsedAsset.issuer ?? "" },
      network: "TESTNET",
      status: "DRAFTED",
      idempotencyKey,
      requestBodyDigest,
      txBodyHash,
      expectedTxHash: built.txHashHex,
      ledgerSequence: ledger.sequence,
      lastErrorCode: null,
      reconciliationAttempts: 0,
      draftTxXdr: built.xdr,
      recipientSignedTxXdr: null,
      signedTxXdr: null,
      createdAt: nowIso,
      updatedAt: nowIso,
      history: [
        {
          from: null,
          to: "DRAFTED",
          timestamp: nowIso,
          actor: "RECIPIENT",
          reason: `Built ${built.route} draft transaction.`,
        },
      ],
    });

    await repos.idempotencyStore.put({
      sessionId: session.sessionId,
      endpoint: "POST /api/v1/claims/self-recovery-draft",
      idempotencyKey,
      requestBodyDigest,
      attemptId,
      createdAt: nowIso,
    });

    return NextResponse.json({ attemptId, status: "DRAFTED", ...built }, { status: 201 });
  } catch (error) {
    return mapOrchestrationError(error);
  }
}

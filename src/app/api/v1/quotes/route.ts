import { createHash } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { getLedgerFreshnessConfig } from "@/config/env";
import {
  CoreOrchestrationError,
  enforceRateLimit,
  getRecoveryOrchestrator,
  requireCsrfProtection,
  requireOperationalCapability,
  requireRecipientAuth,
  requireTrustedOrigin,
} from "@/core";
import { createPostgresRepositories, getPrismaClient } from "@/db";
import { evaluateRecoveryEligibility } from "@/domain";
import {
  checkLedgerFreshness,
  createTestnetHorizonClient,
  normalizeAccountSummary,
  normalizeClaimableBalanceToSnapshot,
  parseHorizonAssetString,
} from "@/stellar";
import { mapOrchestrationError, parseStrictJsonObject } from "../error-response";

export const dynamic = "force-dynamic";

export async function POST(request: NextRequest) {
  try {
    requireTrustedOrigin(request);
    const session = await requireRecipientAuth(request);
    requireCsrfProtection(request, session);
    await enforceRateLimit(request, { category: "QUOTE_CREATE", session });
    requireOperationalCapability("QUOTES");

    const body = await parseStrictJsonObject(request, ["sessionId", "accountId", "balanceId"]);
    if (body instanceof NextResponse) return body;

    const accountId = typeof body["accountId"] === "string" ? body["accountId"].trim() : "";
    const balanceId = typeof body["balanceId"] === "string" ? body["balanceId"].trim() : "";
    const suppliedSessionId = typeof body["sessionId"] === "string" ? body["sessionId"].trim() : "";

    if (suppliedSessionId && suppliedSessionId !== session.sessionId) {
      throw new CoreOrchestrationError(
        "FORBIDDEN",
        "Client-supplied sessionId does not match authenticated session.",
        { httpStatus: 403 },
      );
    }

    if (!accountId || !balanceId) {
      return NextResponse.json(
        {
          error: {
            code: "INVALID_REQUEST",
            message: "Fields 'accountId' and 'balanceId' are required.",
            retryable: false,
          },
        },
        { status: 400 },
      );
    }

    if (accountId !== session.publicKey) {
      throw new CoreOrchestrationError(
        "RESOURCE_OWNERSHIP_MISMATCH",
        "Authenticated wallet public key does not match requested accountId.",
        { httpStatus: 403 },
      );
    }
    const client = createTestnetHorizonClient();
    const [ledger, rawAccount, rawClaim] = await Promise.all([
      client.fetchLatestLedger(),
      client.fetchAccount(accountId),
      client.fetchClaimableBalanceById(balanceId),
    ]);

    if (!rawClaim) {
      return NextResponse.json(
        {
          error: {
            code: "CLAIM_NOT_FOUND",
            message: `Claimable balance "${balanceId}" was not found on Stellar Testnet.`,
            retryable: false,
          },
        },
        { status: 404 },
      );
    }

    const parsedAsset = parseHorizonAssetString(rawClaim.asset);
    const assetRecord =
      !parsedAsset.isNative && parsedAsset.issuer
        ? await client.fetchAsset(parsedAsset.code, parsedAsset.issuer)
        : null;

    const normalizedAccount = normalizeAccountSummary(accountId, rawAccount, ledger);
    const { maxLedgerAgeSeconds } = getLedgerFreshnessConfig();
    const isLedgerFresh = checkLedgerFreshness(ledger.closedAt, maxLedgerAgeSeconds);
    const normalizedClaim = normalizeClaimableBalanceToSnapshot({
      accountId,
      normalizedAccount,
      claim: rawClaim,
      assetRecord,
      ledger,
      isLedgerFresh,
    });

    if ("unsupportedNativeAsset" in normalizedClaim) {
      return NextResponse.json(
        {
          error: {
            code: "UNSUPPORTED_ASSET",
            message: "Native XLM claimable balances do not use the MVP recovery quote route.",
            retryable: false,
          },
        },
        { status: 409 },
      );
    }

    // Persist ClaimSnapshot & EligibilityResult with observed ledgerSequence and observedAt.
    try {
      const repos = createPostgresRepositories(getPrismaClient());
      const snapshotHash = createHash("sha256")
        .update(JSON.stringify(normalizedClaim.snapshot))
        .digest("hex");
      await repos.claimSnapshotRepo.save(normalizedClaim.snapshot, snapshotHash);
      const diag = evaluateRecoveryEligibility(normalizedClaim.snapshot);
      await repos.eligibilityResultRepo.save(
        `elig_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
        diag,
      );
    } catch {
      // Non-fatal if snapshot already exists for same ledgerSequence:balanceId
    }

    if (!isLedgerFresh) {
      throw new CoreOrchestrationError(
        "LEDGER_STALE",
        "Stellar Testnet ledger data is stale. Refresh and retry before requesting a quote.",
        { httpStatus: 503, retryable: true },
      );
    }

    const quote = await getRecoveryOrchestrator().createQuote({
      sessionId: session.sessionId,
      snapshot: normalizedClaim.snapshot,
    });

    return NextResponse.json(quote, { status: 201 });
  } catch (error) {
    return mapOrchestrationError(error);
  }
}

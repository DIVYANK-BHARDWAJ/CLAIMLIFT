import { NextResponse, type NextRequest } from "next/server";
import { getRecoveryOrchestrator } from "@/core";
import {
  createTestnetHorizonClient,
  normalizeAccountSummary,
  normalizeClaimableBalanceToSnapshot,
  parseHorizonAssetString,
} from "@/stellar";
import { mapOrchestrationError, parseStrictJsonObject } from "../error-response";

export const dynamic = "force-dynamic";

export async function POST(request: NextRequest) {
  const body = await parseStrictJsonObject(request, ["sessionId", "accountId", "balanceId"]);
  if (body instanceof NextResponse) return body;

  const sessionId = typeof body["sessionId"] === "string" ? body["sessionId"].trim() : "";
  const accountId = typeof body["accountId"] === "string" ? body["accountId"].trim() : "";
  const balanceId = typeof body["balanceId"] === "string" ? body["balanceId"].trim() : "";

  if (!sessionId || !accountId || !balanceId) {
    return NextResponse.json(
      {
        error: {
          code: "INVALID_REQUEST",
          message: "Fields 'sessionId', 'accountId', and 'balanceId' are required.",
          retryable: false,
        },
      },
      { status: 400 },
    );
  }

  try {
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
    const normalizedClaim = normalizeClaimableBalanceToSnapshot({
      accountId,
      normalizedAccount,
      claim: rawClaim,
      assetRecord,
      ledger,
      isLedgerFresh: true,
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

    const quote = await getRecoveryOrchestrator().createQuote({
      sessionId,
      snapshot: normalizedClaim.snapshot,
    });

    return NextResponse.json(quote, { status: 201 });
  } catch (error) {
    return mapOrchestrationError(error);
  }
}

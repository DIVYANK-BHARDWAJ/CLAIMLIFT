import { NextResponse, type NextRequest } from "next/server";
import { enforceRateLimit } from "@/core";
import { isLiveProviderConnected, resolveProviderForInspection } from "@/core/provider-inspection";
import { inspectAccountClaims, inspectSingleClaim } from "@/stellar";
import { mapInspectionErrorToResponse } from "../error-response";

export const dynamic = "force-dynamic";

const ALLOWED_KEYS = new Set(["accountId", "balanceId", "cursor", "limit"]);

export async function POST(request: NextRequest) {
  try {
    await enforceRateLimit(request, { category: "PUBLIC_INSPECT" });
  } catch (error) {
    return mapInspectionErrorToResponse(error);
  }

  let rawBody: unknown;
  try {
    rawBody = await request.json();
  } catch {
    return NextResponse.json(
      {
        error: {
          code: "INVALID_JSON",
          message: "Request body must be valid JSON.",
          retryable: false,
        },
      },
      { status: 400 },
    );
  }

  if (typeof rawBody !== "object" || rawBody === null || Array.isArray(rawBody)) {
    return NextResponse.json(
      {
        error: {
          code: "INVALID_BODY",
          message: "Request body must be a JSON object containing 'accountId'.",
          retryable: false,
        },
      },
      { status: 400 },
    );
  }

  const record = rawBody as Record<string, unknown>;
  const unknownKeys = Object.keys(record).filter((k) => !ALLOWED_KEYS.has(k));
  if (unknownKeys.length > 0) {
    return NextResponse.json(
      {
        error: {
          code: "UNKNOWN_FIELD",
          message: `Unexpected request field(s): ${unknownKeys.join(", ")}.`,
          retryable: false,
        },
      },
      { status: 400 },
    );
  }

  const accountId = typeof record["accountId"] === "string" ? record["accountId"].trim() : "";
  if (accountId.length === 0) {
    return NextResponse.json(
      {
        error: {
          code: "MISSING_ACCOUNT_ID",
          message: "Field 'accountId' must be a non-empty Stellar Testnet public key string.",
          retryable: false,
        },
      },
      { status: 400 },
    );
  }

  const rawBalanceId = record["balanceId"];
  if (rawBalanceId !== undefined && typeof rawBalanceId !== "string") {
    return NextResponse.json(
      {
        error: {
          code: "INVALID_BALANCE_ID",
          message: "Optional field 'balanceId' must be a string when provided.",
          retryable: false,
        },
      },
      { status: 400 },
    );
  }

  const balanceId = typeof rawBalanceId === "string" ? rawBalanceId.trim() : "";
  const cursor = typeof record["cursor"] === "string" ? record["cursor"].trim() || undefined : undefined;
  const rawLimit = record["limit"];
  const limit =
    typeof rawLimit === "number" && Number.isInteger(rawLimit) && rawLimit >= 1
      ? Math.min(100, rawLimit)
      : undefined;

  try {
    if (balanceId.length > 0) {
      const result = await inspectSingleClaim(accountId, balanceId);
      return NextResponse.json(result, { status: 200 });
    }
    const result = await inspectAccountClaims(accountId, {
      cursor,
      limit,
      resolveProvider: resolveProviderForInspection,
      checkProviderConnected: isLiveProviderConnected,
    });
    return NextResponse.json(result, { status: 200 });
  } catch (error) {
    return mapInspectionErrorToResponse(error);
  }
}

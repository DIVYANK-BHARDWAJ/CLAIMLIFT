import { NextResponse, type NextRequest } from "next/server";
import { enforceRateLimit } from "@/core";
import { isLiveProviderConnected, resolveProviderForInspection } from "@/core/provider-inspection";
import { inspectAccountClaims } from "@/stellar";
import { mapInspectionErrorToResponse } from "./error-response";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  try {
    await enforceRateLimit(request, { category: "PUBLIC_INSPECT" });
    const accountId = request.nextUrl.searchParams.get("accountId")?.trim() ?? "";
    const cursor = request.nextUrl.searchParams.get("cursor")?.trim() || undefined;
    const rawLimit = request.nextUrl.searchParams.get("limit")?.trim();
    const parsedLimit = rawLimit ? Number(rawLimit) : undefined;
    const limit =
      parsedLimit !== undefined && Number.isInteger(parsedLimit) && parsedLimit >= 1
        ? Math.min(100, parsedLimit)
        : undefined;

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

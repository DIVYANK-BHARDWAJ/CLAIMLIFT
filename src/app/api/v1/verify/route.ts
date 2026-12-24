import { NextResponse, type NextRequest } from "next/server";
import { enforceRateLimit } from "@/core";
import { verifyTransactionOnTestnet } from "@/stellar";
import { mapOrchestrationError, parseStrictJsonObject } from "../error-response";

export const dynamic = "force-dynamic";

export async function POST(request: NextRequest) {
  try {
    await enforceRateLimit(request, { category: "RECEIPT_VERIFY" });
  } catch (error) {
    return mapOrchestrationError(error);
  }
  const body = await parseStrictJsonObject(request, [
    "txHash",
    "expectedBalanceId",
    "expectedAssetCode",
    "expectedAssetIssuer",
  ]);
  if (body instanceof NextResponse) return body;

  const txHash = typeof body["txHash"] === "string" ? body["txHash"].trim() : "";
  if (!txHash) {
    return NextResponse.json(
      {
        error: {
          code: "INVALID_REQUEST",
          message: "Field 'txHash' is required (64-character hex string).",
          retryable: false,
        },
      },
      { status: 400 },
    );
  }

  const expectedBalanceId =
    typeof body["expectedBalanceId"] === "string" ? body["expectedBalanceId"].trim() : undefined;
  const expectedAssetCode =
    typeof body["expectedAssetCode"] === "string" ? body["expectedAssetCode"].trim() : undefined;
  const expectedAssetIssuer =
    typeof body["expectedAssetIssuer"] === "string"
      ? body["expectedAssetIssuer"].trim()
      : undefined;

  try {
    const result = await verifyTransactionOnTestnet(txHash, {
      expectedBalanceId,
      expectedAssetCode,
      expectedAssetIssuer,
    });
    return NextResponse.json(result, { status: 200 });
  } catch (error) {
    return mapOrchestrationError(error);
  }
}

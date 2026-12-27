import { NextResponse, type NextRequest } from "next/server";
import { enforceRateLimit, getRecoveryOrchestrator } from "@/core";
import { TX_HASH_HEX_PATTERN } from "@/stellar";
import { mapOrchestrationError } from "../../error-response";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest, context: { params: Promise<{ hash: string }> }) {
  const { hash } = await context.params;
  const normalizedHash = hash.trim().toLowerCase();
  if (!TX_HASH_HEX_PATTERN.test(normalizedHash)) {
    return NextResponse.json(
      {
        error: {
          code: "INVALID_REQUEST",
          message: "Invalid transaction hash format. Expected a 64-character hexadecimal string.",
          retryable: false,
        },
      },
      { status: 400 },
    );
  }
  try {
    await enforceRateLimit(request, { category: "RECEIPT_VERIFY" });
    const receipt = await getRecoveryOrchestrator().getReceiptByTxHash(normalizedHash);
    if (!receipt) {
      return NextResponse.json(
        {
          error: {
            code: "RECEIPT_NOT_FOUND",
            message: `No verified receipt found for transaction hash "${normalizedHash}".`,
            retryable: false,
          },
        },
        { status: 404 },
      );
    }
    return NextResponse.json(receipt, { status: 200 });
  } catch (error) {
    return mapOrchestrationError(error);
  }
}

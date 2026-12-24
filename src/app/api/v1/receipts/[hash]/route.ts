import { NextResponse, type NextRequest } from "next/server";
import { enforceRateLimit, getRecoveryOrchestrator } from "@/core";
import { mapOrchestrationError } from "../../error-response";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest, context: { params: Promise<{ hash: string }> }) {
  const { hash } = await context.params;
  try {
    await enforceRateLimit(request, { category: "RECEIPT_VERIFY" });
    const receipt = await getRecoveryOrchestrator().getReceiptByTxHash(hash);
    if (!receipt) {
      return NextResponse.json(
        {
          error: {
            code: "RECEIPT_NOT_FOUND",
            message: `No verified receipt found for transaction hash "${hash}".`,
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

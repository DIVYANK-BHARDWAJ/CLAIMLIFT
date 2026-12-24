import { NextResponse, type NextRequest } from "next/server";
import { getRecoveryOrchestrator } from "@/core";
import { mapOrchestrationError, parseStrictJsonObject } from "../error-response";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const recipient = request.nextUrl.searchParams.get("recipient")?.trim() || undefined;
  const status = request.nextUrl.searchParams.get("status")?.trim() || undefined;
  try {
    const attempts = await getRecoveryOrchestrator().listAttempts({
      recipientPublicKey: recipient,
      status,
    });
    return NextResponse.json(
      {
        persistenceMode: "EPHEMERAL_IN_MEMORY_DEV",
        attempts,
      },
      { status: 200 },
    );
  } catch (error) {
    return mapOrchestrationError(error);
  }
}

export async function POST(request: NextRequest) {
  const body = await parseStrictJsonObject(request, [
    "sessionId",
    "idempotencyKey",
    "quoteId",
    "recipientPublicKey",
    "balanceId",
    "assetCode",
    "assetIssuer",
  ]);
  if (body instanceof NextResponse) return body;

  const sessionId = typeof body["sessionId"] === "string" ? body["sessionId"].trim() : "";
  const idempotencyKey =
    typeof body["idempotencyKey"] === "string" ? body["idempotencyKey"].trim() : "";
  const quoteId = typeof body["quoteId"] === "string" ? body["quoteId"].trim() : "";
  const recipientPublicKey =
    typeof body["recipientPublicKey"] === "string" ? body["recipientPublicKey"].trim() : "";
  const balanceId = typeof body["balanceId"] === "string" ? body["balanceId"].trim() : "";
  const assetCode = typeof body["assetCode"] === "string" ? body["assetCode"].trim() : "";
  const assetIssuer = typeof body["assetIssuer"] === "string" ? body["assetIssuer"].trim() : "";

  if (
    !sessionId ||
    !idempotencyKey ||
    !quoteId ||
    !recipientPublicKey ||
    !balanceId ||
    !assetCode ||
    !assetIssuer
  ) {
    return NextResponse.json(
      {
        error: {
          code: "INVALID_REQUEST",
          message:
            "Fields sessionId, idempotencyKey, quoteId, recipientPublicKey, balanceId, assetCode, and assetIssuer are required.",
          retryable: false,
        },
      },
      { status: 400 },
    );
  }

  try {
    const attempt = await getRecoveryOrchestrator().acceptQuoteAndCreateAttempt({
      sessionId,
      idempotencyKey,
      quoteId,
      expected: { recipientPublicKey, balanceId, assetCode, assetIssuer },
    });
    return NextResponse.json(attempt, { status: 201 });
  } catch (error) {
    return mapOrchestrationError(error);
  }
}

import { NextResponse, type NextRequest } from "next/server";
import {
  CoreOrchestrationError,
  enforceRateLimit,
  getRecoveryOrchestrator,
  requireCsrfProtection,
  requireRecipientAuth,
  requireResourceOwner,
  requireTrustedOrigin,
} from "@/core";
import { mapOrchestrationError, parseStrictJsonObject } from "../error-response";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const status = request.nextUrl.searchParams.get("status")?.trim() || undefined;
  const cursor = request.nextUrl.searchParams.get("cursor")?.trim() || undefined;
  const rawLimit = request.nextUrl.searchParams.get("limit")?.trim();
  const parsedLimit = rawLimit ? Number(rawLimit) : 25;
  const limit = Number.isInteger(parsedLimit) && parsedLimit >= 1 ? Math.min(100, parsedLimit) : 25;
  try {
    const session = await requireRecipientAuth(request);
    await enforceRateLimit(request, { category: "ATTEMPT_MUTATION", session });
    const page = await getRecoveryOrchestrator().listAttemptsPaginated({
      recipientPublicKey: session.publicKey,
      sessionId: session.sessionId,
      status,
      cursor,
      limit,
    });
    return NextResponse.json(
      {
        persistenceMode: "POSTGRESQL",
        attempts: page.items,
        pagination: {
          limit: page.limit,
          nextCursor: page.nextCursor,
          hasMore: page.hasMore,
        },
      },
      { status: 200 },
    );
  } catch (error) {
    return mapOrchestrationError(error);
  }
}

export async function POST(request: NextRequest) {
  try {
    requireTrustedOrigin(request);
    const session = await requireRecipientAuth(request);
    requireCsrfProtection(request, session);
    await enforceRateLimit(request, { category: "ATTEMPT_MUTATION", session });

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

    const suppliedSessionId = typeof body["sessionId"] === "string" ? body["sessionId"].trim() : "";
    if (suppliedSessionId && suppliedSessionId !== session.sessionId) {
      throw new CoreOrchestrationError(
        "FORBIDDEN",
        "Client-supplied sessionId does not match authenticated session.",
        { httpStatus: 403 },
      );
    }

    const idempotencyKey =
      typeof body["idempotencyKey"] === "string" ? body["idempotencyKey"].trim() : "";
    const quoteId = typeof body["quoteId"] === "string" ? body["quoteId"].trim() : "";
    const recipientPublicKey =
      typeof body["recipientPublicKey"] === "string" ? body["recipientPublicKey"].trim() : "";
    const balanceId = typeof body["balanceId"] === "string" ? body["balanceId"].trim() : "";
    const assetCode = typeof body["assetCode"] === "string" ? body["assetCode"].trim() : "";
    const assetIssuer = typeof body["assetIssuer"] === "string" ? body["assetIssuer"].trim() : "";

    if (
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
              "Fields idempotencyKey, quoteId, recipientPublicKey, balanceId, assetCode, and assetIssuer are required.",
            retryable: false,
          },
        },
        { status: 400 },
      );
    }

    if (recipientPublicKey !== session.publicKey) {
      throw new CoreOrchestrationError(
        "RESOURCE_OWNERSHIP_MISMATCH",
        "Authenticated wallet public key does not match recipientPublicKey.",
        { httpStatus: 403 },
      );
    }

    const orchestrator = getRecoveryOrchestrator();
    const quote = await orchestrator.getQuote(quoteId);
    requireResourceOwner(session, quote);

    const attempt = await orchestrator.acceptQuoteAndCreateAttempt({
      sessionId: session.sessionId,
      idempotencyKey,
      quoteId,
      expected: { recipientPublicKey, balanceId, assetCode, assetIssuer },
    });
    return NextResponse.json(attempt, { status: 201 });
  } catch (error) {
    return mapOrchestrationError(error);
  }
}

import { NextResponse, type NextRequest } from "next/server";
import {
  CoreOrchestrationError,
  enforceRateLimit,
  getRecoveryOrchestrator,
  requireCsrfProtection,
  requireOperationalCapability,
  requireRecipientAuth,
  requireResourceOwner,
  requireTrustedOrigin,
  verifyRecipientSignedTransaction,
} from "@/core";
import { mapOrchestrationError, parseStrictJsonObject } from "../../../error-response";

export const dynamic = "force-dynamic";

export async function POST(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params;
  try {
    requireTrustedOrigin(request);
    const session = await requireRecipientAuth(request);
    requireCsrfProtection(request, session);
    await enforceRateLimit(request, { category: "PROVIDER_SIGN", session });
    requireOperationalCapability("PROVIDER_SIGNING");

    const body = await parseStrictJsonObject(request, ["signedTxXdr", "networkPassphrase"]);
    if (body instanceof NextResponse) return body;

    const signedTxXdr = typeof body["signedTxXdr"] === "string" ? body["signedTxXdr"].trim() : "";
    const networkPassphrase =
      typeof body["networkPassphrase"] === "string" ? body["networkPassphrase"] : "";

    if (!signedTxXdr || !networkPassphrase) {
      return NextResponse.json(
        {
          error: {
            code: "INVALID_REQUEST",
            message: "Fields 'signedTxXdr' and 'networkPassphrase' are required.",
            retryable: false,
          },
        },
        { status: 400 },
      );
    }

    const orchestrator = getRecoveryOrchestrator();
    const existing = await orchestrator.getAttempt(id);
    requireResourceOwner(session, existing);

    if (existing.status === "RECIPIENT_SIGNED") {
      if (!existing.quoteId || !existing.expectedTxHash || !existing.recipientSignedTxXdr) {
        throw new CoreOrchestrationError(
          "INVALID_REQUEST",
          "Attempt is missing verified recipient-signed state.",
          { httpStatus: 409 },
        );
      }
      const quote = await orchestrator.getQuote(existing.quoteId);
      verifyRecipientSignedTransaction({
        recipientSignedTxXdr: signedTxXdr,
        expectedTxHash: existing.expectedTxHash,
        quote,
        networkPassphrase,
      });
      if (signedTxXdr !== existing.recipientSignedTxXdr) {
        throw new CoreOrchestrationError(
          "TX_BODY_MISMATCH",
          "Supplied signed XDR does not match the previously verified recipient-signed transaction.",
          { httpStatus: 409 },
        );
      }
    } else {
      await orchestrator.submitRecipientSignature(id, signedTxXdr, networkPassphrase);
    }

    const attempt = await orchestrator.applyProviderSignature(id);
    return NextResponse.json(attempt, { status: 200 });
  } catch (error) {
    return mapOrchestrationError(error);
  }
}

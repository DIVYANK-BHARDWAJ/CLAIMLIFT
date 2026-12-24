import { NextResponse, type NextRequest } from "next/server";
import {
  enforceRateLimit,
  getRecoveryOrchestrator,
  requireCsrfProtection,
  requireOperationalCapability,
  requireRecipientAuth,
  requireResourceOwner,
  requireTrustedOrigin,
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

    await orchestrator.submitRecipientSignature(id, signedTxXdr, networkPassphrase);
    const attempt = await orchestrator.applyProviderSignature(id);
    return NextResponse.json(attempt, { status: 200 });
  } catch (error) {
    return mapOrchestrationError(error);
  }
}

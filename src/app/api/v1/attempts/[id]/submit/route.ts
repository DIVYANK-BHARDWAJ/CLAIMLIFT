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
import { mapOrchestrationError } from "../../../error-response";

export const dynamic = "force-dynamic";

export async function POST(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params;
  try {
    requireTrustedOrigin(request);
    const session = await requireRecipientAuth(request);
    requireCsrfProtection(request, session);
    await enforceRateLimit(request, { category: "ATTEMPT_MUTATION", session });
    requireOperationalCapability("SUBMISSION");
    const orchestrator = getRecoveryOrchestrator();
    const existing = await orchestrator.getAttempt(id);
    requireResourceOwner(session, existing);

    const result = await orchestrator.submitAttempt(id);
    return NextResponse.json(result, { status: 200 });
  } catch (error) {
    return mapOrchestrationError(error);
  }
}

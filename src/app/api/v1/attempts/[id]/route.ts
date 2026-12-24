import { NextResponse, type NextRequest } from "next/server";
import {
  enforceRateLimit,
  getRecoveryOrchestrator,
  requireRecipientAuth,
  requireResourceOwner,
} from "@/core";
import { mapOrchestrationError } from "../../error-response";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params;
  try {
    const session = await requireRecipientAuth(request);
    await enforceRateLimit(request, { category: "ATTEMPT_MUTATION", session });
    const attempt = await getRecoveryOrchestrator().getAttempt(id);
    requireResourceOwner(session, attempt);
    return NextResponse.json(attempt, { status: 200 });
  } catch (error) {
    return mapOrchestrationError(error);
  }
}

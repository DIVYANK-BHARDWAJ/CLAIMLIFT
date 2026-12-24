import { NextResponse, type NextRequest } from "next/server";
import {
  enforceRateLimit,
  getRecoveryOrchestrator,
  requireCsrfProtection,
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
    await enforceRateLimit(request, { category: "ATTEMPT_MUTATION", session });

    const body = await parseStrictJsonObject(request, ["reason"]);
    if (body instanceof NextResponse) return body;

    const reason = typeof body["reason"] === "string" ? body["reason"].trim() : undefined;

    const orchestrator = getRecoveryOrchestrator();
    const existing = await orchestrator.getAttempt(id);
    requireResourceOwner(session, existing);

    const attempt = await orchestrator.cancelAttempt(id, reason);
    return NextResponse.json(attempt, { status: 200 });
  } catch (error) {
    return mapOrchestrationError(error);
  }
}

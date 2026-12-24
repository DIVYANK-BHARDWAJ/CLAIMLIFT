import { NextResponse, type NextRequest } from "next/server";
import { computeSessionCsrfToken, enforceRateLimit, requireAuth } from "@/core";
import { mapOrchestrationError } from "../../error-response";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  try {
    await enforceRateLimit(request, { category: "HEALTH" });
    const session = await requireAuth(request);
    return NextResponse.json(
      { session, csrfToken: computeSessionCsrfToken(session.sessionId) },
      { status: 200 },
    );
  } catch (error) {
    return mapOrchestrationError(error);
  }
}

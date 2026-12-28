import { NextResponse, type NextRequest } from "next/server";
import { extractSessionToken, getAuthService, getRecoveryOrchestrator } from "@/core";
import { mapOrchestrationError } from "../error-response";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  try {
    let recipientPublicKey: string | null = null;
    try {
      const token = extractSessionToken(request);
      if (token) {
        const session = await getAuthService().validateSessionToken(token);
        recipientPublicKey = session.publicKey;
      }
    } catch {
      recipientPublicKey = null;
    }

    const summary = await getRecoveryOrchestrator().getSummary({ recipientPublicKey });
    return NextResponse.json(summary, { status: 200 });
  } catch (error) {
    return mapOrchestrationError(error);
  }
}

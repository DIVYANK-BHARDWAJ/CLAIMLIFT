import { NextResponse, type NextRequest } from "next/server";
import { getRecoveryOrchestrator } from "@/core";
import { mapOrchestrationError } from "../../../error-response";

export const dynamic = "force-dynamic";

export async function POST(_request: NextRequest, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params;
  try {
    const attempt = await getRecoveryOrchestrator().draftAttemptTransaction(id);
    return NextResponse.json(attempt, { status: 200 });
  } catch (error) {
    return mapOrchestrationError(error);
  }
}

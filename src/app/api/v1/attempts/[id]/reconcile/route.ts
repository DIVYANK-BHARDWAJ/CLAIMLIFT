import { NextResponse, type NextRequest } from "next/server";
import { getRecoveryOrchestrator } from "@/core";
import { mapOrchestrationError } from "../../../error-response";

export const dynamic = "force-dynamic";

export async function POST(_request: NextRequest, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params;
  try {
    const result = await getRecoveryOrchestrator().reconcileAttempt(id);
    return NextResponse.json(result, { status: 200 });
  } catch (error) {
    return mapOrchestrationError(error);
  }
}

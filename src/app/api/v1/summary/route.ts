import { NextResponse } from "next/server";
import { getRecoveryOrchestrator } from "@/core";
import { mapOrchestrationError } from "../error-response";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const summary = await getRecoveryOrchestrator().getSummary();
    return NextResponse.json(summary, { status: 200 });
  } catch (error) {
    return mapOrchestrationError(error);
  }
}

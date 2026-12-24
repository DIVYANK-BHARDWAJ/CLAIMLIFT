import { NextResponse, type NextRequest } from "next/server";
import { enforceRateLimit, getHealthStatus } from "@/core";
import { mapOrchestrationError } from "../error-response";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  try {
    await enforceRateLimit(request, { category: "HEALTH" });
    const status = await getHealthStatus({ checkDependencies: true });
    return NextResponse.json(status, { status: status.ready ? 200 : 503 });
  } catch (error) {
    return mapOrchestrationError(error);
  }
}

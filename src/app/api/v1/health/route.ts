import { NextResponse, type NextRequest } from "next/server";
import { enforceRateLimit, getHealthStatus } from "@/core";
import { mapOrchestrationError } from "../error-response";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  try {
    await enforceRateLimit(request, { category: "HEALTH" });
    const status = await getHealthStatus({ checkDependencies: false });
    return NextResponse.json(status, { status: 200 });
  } catch (error) {
    return mapOrchestrationError(error);
  }
}

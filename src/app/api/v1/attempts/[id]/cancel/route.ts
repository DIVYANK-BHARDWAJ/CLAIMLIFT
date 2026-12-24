import { NextResponse, type NextRequest } from "next/server";
import { getRecoveryOrchestrator } from "@/core";
import { mapOrchestrationError, parseStrictJsonObject } from "../../../error-response";

export const dynamic = "force-dynamic";

export async function POST(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params;
  const body = await parseStrictJsonObject(request, ["reason"]);
  if (body instanceof NextResponse) return body;

  const reason = typeof body["reason"] === "string" ? body["reason"].trim() : undefined;

  try {
    const attempt = await getRecoveryOrchestrator().cancelAttempt(id, reason);
    return NextResponse.json(attempt, { status: 200 });
  } catch (error) {
    return mapOrchestrationError(error);
  }
}

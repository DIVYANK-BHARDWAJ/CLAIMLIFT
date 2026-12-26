import { NextResponse } from "next/server";
import { isCoreOrchestrationError, RateLimitExceededError } from "@/core";
import { isDomainError } from "@/domain";
import { isStellarAdapterError } from "@/stellar";

export function mapOrchestrationError(error: unknown) {
  if (error instanceof RateLimitExceededError) {
    return NextResponse.json(
      { error: { code: error.code, message: error.message, retryable: error.retryable } },
      {
        status: 429,
        headers: { "Retry-After": String(error.retryAfterSeconds) },
      },
    );
  }

  if (isCoreOrchestrationError(error)) {
    return NextResponse.json(
      { error: { code: error.code, message: error.message, retryable: error.retryable } },
      {
        status: error.httpStatus,
        ...(error.retryAfterSeconds !== undefined
          ? { headers: { "Retry-After": String(error.retryAfterSeconds) } }
          : {}),
      },
    );
  }

  if (isDomainError(error)) {
    const status =
      error.code === "INVALID_TRANSITION" || error.code === "TERMINAL_STATE_LOCKED" ? 409 : 400;
    return NextResponse.json(
      { error: { code: error.code, message: error.message, retryable: error.retryable } },
      { status },
    );
  }

  if (isStellarAdapterError(error)) {
    const status =
      error.code === "INVALID_PUBLIC_KEY" ||
      error.code === "INVALID_BALANCE_ID" ||
      error.code === "UNSUPPORTED_NETWORK" ||
      error.code === "TX_VALIDATION_FAILED" ||
      error.code === "INVALID_SIGNATURE"
        ? 400
        : error.code === "CLAIM_NOT_FOUND" || error.code === "ACCOUNT_NOT_FOUND"
          ? 404
          : error.code === "HORIZON_TIMEOUT"
            ? 504
            : 503;
    return NextResponse.json(
      { error: { code: error.code, message: error.message, retryable: error.retryable } },
      { status },
    );
  }

  return NextResponse.json(
    {
      error: {
        code: "INTERNAL_ERROR",
        message: "An unexpected orchestration error occurred.",
        retryable: true,
      },
    },
    { status: 500 },
  );
}

export async function parseStrictJsonObject(
  request: Request,
  allowedKeys: readonly string[],
): Promise<Record<string, unknown> | NextResponse> {
  let raw: unknown;
  try {
    raw = await request.json();
  } catch {
    return NextResponse.json(
      {
        error: {
          code: "INVALID_JSON",
          message: "Request body must be valid JSON.",
          retryable: false,
        },
      },
      { status: 400 },
    );
  }

  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    return NextResponse.json(
      {
        error: {
          code: "INVALID_BODY",
          message: "Request body must be a JSON object.",
          retryable: false,
        },
      },
      { status: 400 },
    );
  }

  const record = raw as Record<string, unknown>;
  const allowed = new Set(allowedKeys);
  const unknownKeys = Object.keys(record).filter((k) => !allowed.has(k));
  if (unknownKeys.length > 0) {
    return NextResponse.json(
      {
        error: {
          code: "UNKNOWN_FIELD",
          message: `Unexpected request field(s): ${unknownKeys.join(", ")}.`,
          retryable: false,
        },
      },
      { status: 400 },
    );
  }

  return record;
}

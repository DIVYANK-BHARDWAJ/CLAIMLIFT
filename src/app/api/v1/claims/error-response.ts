import { NextResponse } from "next/server";
import { isCoreOrchestrationError, RateLimitExceededError } from "@/core";
import { isDomainError } from "@/domain";
import { isStellarAdapterError } from "@/stellar";

export interface ApiErrorBody {
  readonly error: {
    readonly code: string;
    readonly message: string;
    readonly retryable: boolean;
  };
}

export function mapInspectionErrorToResponse(error: unknown): NextResponse<ApiErrorBody> {
  if (error instanceof RateLimitExceededError) {
    return NextResponse.json(
      {
        error: {
          code: error.code,
          message: error.message,
          retryable: error.retryable,
        },
      },
      {
        status: 429,
        headers: { "Retry-After": String(error.retryAfterSeconds) },
      },
    );
  }

  if (isCoreOrchestrationError(error)) {
    return NextResponse.json(
      {
        error: {
          code: error.code,
          message: error.message,
          retryable: error.retryable,
        },
      },
      { status: error.httpStatus },
    );
  }

  if (isStellarAdapterError(error)) {
    const status =
      error.code === "INVALID_PUBLIC_KEY" || error.code === "INVALID_BALANCE_ID"
        ? 400
        : error.code === "CLAIM_NOT_FOUND" || error.code === "ACCOUNT_NOT_FOUND"
          ? 404
          : error.code === "HORIZON_TIMEOUT"
            ? 504
            : error.code === "UNSUPPORTED_NETWORK"
              ? 400
              : 503;

    return NextResponse.json(
      {
        error: {
          code: error.code,
          message: error.message,
          retryable: error.retryable,
        },
      },
      { status },
    );
  }

  if (isDomainError(error)) {
    return NextResponse.json(
      {
        error: {
          code: error.code,
          message: error.message,
          retryable: error.retryable,
        },
      },
      { status: 400 },
    );
  }

  return NextResponse.json(
    {
      error: {
        code: "INTERNAL_ERROR",
        message: "An unexpected error occurred while inspecting Stellar Testnet data.",
        retryable: true,
      },
    },
    { status: 500 },
  );
}

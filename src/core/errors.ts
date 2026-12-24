export type CoreErrorCode =
  | "QUOTE_NOT_FOUND"
  | "QUOTE_EXPIRED"
  | "QUOTE_STATUS_INVALID"
  | "QUOTE_MISMATCH"
  | "ATTEMPT_NOT_FOUND"
  | "ATTEMPT_LEASE_CONFLICT"
  | "IDEMPOTENCY_CONFLICT"
  | "PROVIDER_UNAVAILABLE"
  | "PROVIDER_SIGNER_UNCONFIGURED"
  | "NOT_ELIGIBLE"
  | "TX_BODY_MISMATCH"
  | "TX_HASH_MISSING"
  | "RECONCILIATION_REQUIRED"
  | "SETTLEMENT_MISMATCH"
  | "INVALID_REQUEST";

export class CoreOrchestrationError extends Error {
  public readonly code: CoreErrorCode;
  public readonly httpStatus: number;
  public readonly retryable: boolean;

  constructor(
    code: CoreErrorCode,
    message: string,
    options?: {
      readonly httpStatus?: number | undefined;
      readonly retryable?: boolean | undefined;
      readonly cause?: unknown;
    },
  ) {
    super(message, options?.cause !== undefined ? { cause: options.cause } : undefined);
    this.name = "CoreOrchestrationError";
    this.code = code;
    this.httpStatus = options?.httpStatus ?? 400;
    this.retryable = options?.retryable ?? false;
  }
}

export function isCoreOrchestrationError(error: unknown): error is CoreOrchestrationError {
  return error instanceof CoreOrchestrationError;
}

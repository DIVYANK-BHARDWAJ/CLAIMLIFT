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
  | "PERSISTENCE_ERROR"
  | "DATABASE_TIMEOUT"
  | "DATABASE_POOL_EXHAUSTED"
  | "DATABASE_LOCK_TIMEOUT"
  | "DATABASE_UNAVAILABLE"
  | "INVALID_REQUEST"
  | "AUTH_REQUIRED"
  | "INVALID_AUTH_CHALLENGE"
  | "AUTH_CHALLENGE_EXPIRED"
  | "AUTH_CHALLENGE_ALREADY_USED"
  | "INVALID_SIGNATURE"
  | "SESSION_EXPIRED"
  | "SESSION_REVOKED"
  | "FORBIDDEN"
  | "RESOURCE_NOT_FOUND"
  | "RESOURCE_OWNERSHIP_MISMATCH"
  | "INVENTORY_INSUFFICIENT"
  | "INVENTORY_PAUSED"
  | "INVENTORY_RESERVATION_FAILED"
  | "INVENTORY_RESERVATION_EXPIRED"
  | "ASSET_UNSUPPORTED"
  | "PROVIDER_SIGNER_UNAVAILABLE"
  | "QUOTE_NOT_ACTIVE"
  | "LEDGER_STALE"
  | "LEDGER_UNAVAILABLE"
  | "CLAIM_CHANGED"
  | "CLAIM_ALREADY_CLAIMED"
  | "TRUSTLINE_STATE_CHANGED"
  | "PROVIDER_RECHECK_FAILED"
  | "SIGNING_POLICY_REJECTED"
  | "SUBMISSION_TIMEOUT"
  | "SUBMISSION_UNKNOWN"
  | "RATE_LIMITED"
  | "RATE_LIMITER_UNAVAILABLE"
  | "ORIGIN_REQUIRED"
  | "ORIGIN_NOT_ALLOWED"
  | "CSRF_TOKEN_INVALID"
  | "QUOTES_DISABLED"
  | "PROVIDER_SIGNING_DISABLED"
  | "SUBMISSION_DISABLED"
  | "RECONCILIATION_DISABLED"
  | "SETTLEMENT_DISABLED";

export class CoreOrchestrationError extends Error {
  public readonly code: CoreErrorCode;
  public readonly httpStatus: number;
  public readonly retryable: boolean;
  public readonly retryAfterSeconds: number | undefined;

  constructor(
    code: CoreErrorCode,
    message: string,
    options?: {
      readonly httpStatus?: number | undefined;
      readonly retryable?: boolean | undefined;
      readonly retryAfterSeconds?: number | undefined;
      readonly cause?: unknown;
    },
  ) {
    super(message, options?.cause !== undefined ? { cause: options.cause } : undefined);
    this.name = "CoreOrchestrationError";
    this.code = code;
    this.httpStatus = options?.httpStatus ?? 400;
    this.retryable = options?.retryable ?? false;
    this.retryAfterSeconds = options?.retryAfterSeconds;
  }
}

export function isCoreOrchestrationError(error: unknown): error is CoreOrchestrationError {
  return error instanceof CoreOrchestrationError;
}

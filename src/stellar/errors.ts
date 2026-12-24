export type StellarAdapterErrorCode =
  | "INVALID_PUBLIC_KEY"
  | "INVALID_BALANCE_ID"
  | "UNSUPPORTED_NETWORK"
  | "ACCOUNT_NOT_FOUND"
  | "CLAIM_NOT_FOUND"
  | "HORIZON_TIMEOUT"
  | "HORIZON_ERROR"
  | "INVALID_HORIZON_RESPONSE"
  | "TX_BUILD_ERROR"
  | "TX_VALIDATION_FAILED"
  | "INVALID_SIGNATURE";

export class StellarAdapterError extends Error {
  public readonly code: StellarAdapterErrorCode;
  public readonly retryable: boolean;
  public readonly httpStatus?: number | undefined;

  constructor(
    code: StellarAdapterErrorCode,
    message: string,
    options?: {
      readonly retryable?: boolean | undefined;
      readonly httpStatus?: number | undefined;
      readonly cause?: unknown;
    },
  ) {
    super(message, options?.cause !== undefined ? { cause: options.cause } : undefined);
    this.name = "StellarAdapterError";
    this.code = code;
    this.retryable = options?.retryable ?? false;
    this.httpStatus = options?.httpStatus;
  }
}

export function isStellarAdapterError(error: unknown): error is StellarAdapterError {
  return error instanceof StellarAdapterError;
}

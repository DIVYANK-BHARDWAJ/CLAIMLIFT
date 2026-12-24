export type DomainErrorCode =
  | "INVALID_TRANSITION"
  | "TERMINAL_STATE_LOCKED"
  | "INVALID_INPUT"
  | "INVALID_AMOUNT"
  | "AMOUNT_OUT_OF_RANGE"
  | "UNKNOWN_FIELD"
  | "UNSUPPORTED_NETWORK";

export interface DomainErrorDetails {
  readonly [key: string]: string | number | boolean | null | readonly string[];
}

export class DomainError extends Error {
  public readonly code: DomainErrorCode;
  public readonly retryable: boolean;
  public readonly details?: DomainErrorDetails | undefined;

  constructor(
    code: DomainErrorCode,
    message: string,
    options?: {
      readonly retryable?: boolean | undefined;
      readonly details?: DomainErrorDetails | undefined;
    },
  ) {
    super(message);
    this.name = "DomainError";
    this.code = code;
    this.retryable = options?.retryable ?? false;
    this.details = options?.details;
  }
}

export function isDomainError(error: unknown): error is DomainError {
  return error instanceof DomainError;
}

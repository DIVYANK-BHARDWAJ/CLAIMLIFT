export interface ApiErrorPayload {
  readonly error?: {
    readonly code?: string;
    readonly message?: string;
    readonly retryable?: boolean;
  };
}

export interface FormattedApiError {
  readonly code: string;
  readonly message: string;
}

const CODE_MESSAGES: Readonly<Record<string, string>> = {
  AUTH_REQUIRED:
    "Authentication is required. Connect your Stellar Testnet wallet and sign the challenge.",
  SESSION_EXPIRED:
    "Your wallet session expired. Reconnect and sign a fresh authentication challenge.",
  SESSION_REVOKED:
    "Your wallet session was revoked. Sign in again with your Stellar Testnet wallet.",
  INVALID_SIGNATURE: "Wallet signature verification failed. Please retry signing.",
  FORBIDDEN: "Access denied for this request or origin.",
  RESOURCE_OWNERSHIP_MISMATCH:
    "Ownership mismatch: this resource belongs to a different Stellar Testnet wallet.",
  CSRF_INVALID: "Security token mismatch. Refresh your session and try again.",
  UNTRUSTED_ORIGIN: "Request origin is not permitted.",
  QUOTE_EXPIRED:
    "This recovery quote expired and its inventory reservation was released. Request a new quote.",
  INVENTORY_INSUFFICIENT:
    "Provider Testnet XLM inventory is currently insufficient for this quote.",
  PROVIDER_UNAVAILABLE: "No active Stellar Testnet provider inventory is currently available.",
  LEDGER_UNAVAILABLE:
    "Stellar Testnet Horizon is temporarily unavailable. Please try again shortly.",
  LEDGER_STALE:
    "Stellar Testnet ledger data is stale. Refresh inspection before requesting a quote.",
  QUOTES_DISABLED: "Quote creation is temporarily paused by an operational safety switch.",
  PROVIDER_SIGNING_DISABLED:
    "Provider co-signing is temporarily paused by an operational safety switch.",
  SUBMISSION_DISABLED:
    "Transaction submission is temporarily paused by an operational safety switch.",
  RECONCILIATION_DISABLED:
    "Manual reconciliation is temporarily paused by an operational safety switch.",
  SETTLEMENT_DISABLED: "Recovery settlement is temporarily paused by an operational safety switch.",
  PROVIDER_RECHECK_FAILED:
    "Pre-sign ledger recheck failed because on-ledger claim or inventory state changed.",
  CLAIM_ALREADY_CLAIMED: "This claimable balance has already been claimed on Stellar Testnet.",
  TRUSTLINE_STATE_CHANGED:
    "Your account trustline state changed since the quote was created. Re-inspect the claim.",
  SUBMISSION_TIMEOUT:
    "Submission timed out in an UNKNOWN state. Do NOT retry or create a new transaction—reconcile by the expected transaction hash.",
  SUBMISSION_UNKNOWN:
    "Submission status is UNKNOWN. Do NOT retry—reconcile using the persisted expected transaction hash.",
  IDEMPOTENCY_CONFLICT: "This idempotency key was already used with different request parameters.",
};

/**
 * Formats backend API error responses into safe, user-understandable messages
 * without exposing internal SQL, tokens, or stack traces.
 */
export function formatApiError(
  status: number,
  payload: ApiErrorPayload | null | undefined,
  retryAfterHeader?: string | null,
  fallbackMessage = "Request failed. Please try again.",
): FormattedApiError {
  const code = payload?.error?.code ?? `HTTP_${status}`;

  if (status === 429 || code === "RATE_LIMITED") {
    const retryAfter = retryAfterHeader?.trim();
    const waitHint =
      retryAfter && /^\d+$/.test(retryAfter)
        ? ` Please wait ${retryAfter} seconds before retrying.`
        : " Please wait a moment before retrying.";
    return {
      code: "RATE_LIMITED",
      message: `Too many requests.${waitHint}`,
    };
  }

  const mapped = CODE_MESSAGES[code];
  if (mapped) {
    return { code, message: mapped };
  }

  if (status === 401) {
    return { code, message: CODE_MESSAGES["AUTH_REQUIRED"]! };
  }
  if (status === 403) {
    return { code, message: CODE_MESSAGES["FORBIDDEN"]! };
  }
  if (status === 409) {
    return {
      code,
      message:
        payload?.error?.message ??
        "Request conflicts with the current state of this quote or attempt.",
    };
  }
  if (status === 503) {
    return {
      code,
      message:
        payload?.error?.message ??
        "Service temporarily unavailable on Stellar Testnet. Please retry shortly.",
    };
  }
  if (status === 504) {
    return { code: "SUBMISSION_TIMEOUT", message: CODE_MESSAGES["SUBMISSION_TIMEOUT"]! };
  }

  return {
    code,
    message: payload?.error?.message ?? fallbackMessage,
  };
}

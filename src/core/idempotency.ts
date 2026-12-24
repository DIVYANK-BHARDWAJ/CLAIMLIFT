import { createHash, randomUUID } from "node:crypto";
import { CoreOrchestrationError } from "./errors";
import type { AttemptLeaseStore, IdempotencyRecord, IdempotencyStore } from "./ports";

/**
 * Produces a deterministic SHA-256 hex digest for a JSON-serializable request payload
 * by sorting object keys recursively.
 */
function canonicalize(value: unknown): string {
  if (value === null || typeof value !== "object") {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => canonicalize(item)).join(",")}]`;
  }
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => a.localeCompare(b));
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalize(v)}`).join(",")}}`;
}

export function computeRequestBodyDigest(payload: unknown): string {
  return createHash("sha256").update(canonicalize(payload)).digest("hex");
}

export interface IdempotencyCheckResult {
  readonly isDuplicate: boolean;
  readonly existingAttemptId: string | null;
  readonly requestBodyDigest: string;
}

/**
 * Enforces idempotency bound to (sessionId, endpoint, idempotencyKey, requestBodyDigest).
 * - Identical duplicate request returns the original attemptId.
 * - Reusing an idempotencyKey with a conflicting payload throws IDEMPOTENCY_CONFLICT (409).
 */
export async function checkIdempotency(
  store: IdempotencyStore,
  input: {
    readonly sessionId: string;
    readonly endpoint: string;
    readonly idempotencyKey: string;
    readonly payload: unknown;
  },
): Promise<IdempotencyCheckResult> {
  const key = input.idempotencyKey.trim();
  if (key.length < 8 || key.length > 128) {
    throw new CoreOrchestrationError(
      "INVALID_REQUEST",
      "Idempotency key must be between 8 and 128 characters.",
      { httpStatus: 400 },
    );
  }

  const requestBodyDigest = computeRequestBodyDigest(input.payload);
  const existing = await store.get(input.sessionId, input.endpoint, key);

  if (existing === null) {
    return { isDuplicate: false, existingAttemptId: null, requestBodyDigest };
  }

  if (existing.requestBodyDigest !== requestBodyDigest) {
    throw new CoreOrchestrationError(
      "IDEMPOTENCY_CONFLICT",
      "Idempotency key was already used with a different request payload.",
      { httpStatus: 409 },
    );
  }

  return {
    isDuplicate: true,
    existingAttemptId: existing.attemptId,
    requestBodyDigest,
  };
}

export async function recordIdempotency(
  store: IdempotencyStore,
  record: IdempotencyRecord,
): Promise<void> {
  await store.put(record);
}

/**
 * Executes an async critical section under an attempt-level lease to prevent
 * concurrent signing or duplicate submission races.
 */
export async function withAttemptLease<T>(
  leaseStore: AttemptLeaseStore,
  attemptId: string,
  fn: () => Promise<T>,
  ttlMs = 30_000,
): Promise<T> {
  const ownerToken = randomUUID();
  const acquired = await leaseStore.acquire(attemptId, ownerToken, ttlMs);
  if (!acquired) {
    throw new CoreOrchestrationError(
      "ATTEMPT_LEASE_CONFLICT",
      `Attempt "${attemptId}" is currently locked by another in-flight operation. Retry shortly.`,
      { httpStatus: 409, retryable: true },
    );
  }

  try {
    return await fn();
  } finally {
    await leaseStore.release(attemptId, ownerToken);
  }
}

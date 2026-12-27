import { DomainError } from "@/domain/errors";
import type {
  AttemptStateTransitionRecord,
  AttemptStatus,
  IsoTimestamp,
  RecoveryAttempt,
  TerminalAttemptStatus,
} from "@/domain/types";

export const TERMINAL_ATTEMPT_STATUSES: ReadonlySet<TerminalAttemptStatus> = new Set([
  "CONFIRMED",
  "FAILED",
  "REJECTED",
  "EXPIRED",
  "CANCELLED",
]);

/**
 * Explicit allowed transitions matching CLAIMLIFT 2.0 PRD §9.
 * UNKNOWN intentionally allows self-transition to support hash-based reconciliation polling
 * without blindly creating or resubmitting a new transaction.
 */
export const ALLOWED_ATTEMPT_TRANSITIONS: Readonly<
  Record<AttemptStatus, readonly AttemptStatus[]>
> = {
  CREATED: ["ELIGIBILITY_CHECKED", "REJECTED"],
  ELIGIBILITY_CHECKED: ["QUOTED", "REJECTED"],
  QUOTED: ["ACCEPTED", "EXPIRED", "CANCELLED"],
  ACCEPTED: ["DRAFTED", "EXPIRED"],
  DRAFTED: ["RECIPIENT_SIGNED", "CANCELLED", "EXPIRED"],
  RECIPIENT_SIGNED: ["PROVIDER_SIGNED", "SUBMITTED", "REJECTED"],
  PROVIDER_SIGNED: ["SUBMITTED"],
  SUBMITTED: ["CONFIRMED", "FAILED", "UNKNOWN"],
  UNKNOWN: ["CONFIRMED", "FAILED", "UNKNOWN"],
  CONFIRMED: [],
  FAILED: [],
  REJECTED: [],
  EXPIRED: [],
  CANCELLED: [],
};

export function isTerminalAttemptStatus(status: AttemptStatus): status is TerminalAttemptStatus {
  return TERMINAL_ATTEMPT_STATUSES.has(status as TerminalAttemptStatus);
}

export function getAllowedNextStatuses(status: AttemptStatus): readonly AttemptStatus[] {
  return ALLOWED_ATTEMPT_TRANSITIONS[status];
}

export function canTransitionAttemptStatus(from: AttemptStatus, to: AttemptStatus): boolean {
  return ALLOWED_ATTEMPT_TRANSITIONS[from].includes(to);
}

/**
 * Throws a typed DomainError if transitioning from `from` to `to` is prohibited.
 */
export function assertValidAttemptTransition(from: AttemptStatus, to: AttemptStatus): void {
  if (isTerminalAttemptStatus(from)) {
    throw new DomainError(
      "TERMINAL_STATE_LOCKED",
      `Cannot transition attempt out of terminal state "${from}" to "${to}".`,
      { details: { from, to } },
    );
  }

  if (!canTransitionAttemptStatus(from, to)) {
    throw new DomainError(
      "INVALID_TRANSITION",
      `Invalid attempt state transition from "${from}" to "${to}".`,
      {
        details: {
          from,
          to,
          allowedNext: ALLOWED_ATTEMPT_TRANSITIONS[from],
        },
      },
    );
  }
}

/**
 * Explicitly enforces the PRD timeout/retry safety invariant:
 * once a signed transaction may have been broadcast (SUBMITTED or UNKNOWN),
 * callers must reconcile by expected transaction hash rather than resubmitting.
 */
export function mustReconcileBeforeRetry(status: AttemptStatus): boolean {
  return status === "SUBMITTED" || status === "UNKNOWN";
}

export interface TransitionAttemptInput {
  readonly to: AttemptStatus;
  readonly reason: string;
  readonly actor: AttemptStateTransitionRecord["actor"];
  readonly timestamp: IsoTimestamp;
  readonly metadata?: Readonly<Record<string, string | number | boolean | null>> | undefined;
  readonly quoteId?: string | null | undefined;
  readonly txBodyHash?: string | null | undefined;
  readonly expectedTxHash?: string | null | undefined;
  readonly ledgerSequence?: number | null | undefined;
  readonly lastErrorCode?: string | null | undefined;
}

/**
 * Pure, immutable state transition function for a RecoveryAttempt.
 * Validates the transition, records audit metadata, and returns a new object.
 */
export function transitionRecoveryAttempt(
  attempt: RecoveryAttempt,
  input: TransitionAttemptInput,
): RecoveryAttempt {
  assertValidAttemptTransition(attempt.status, input.to);

  if (input.reason.trim().length === 0) {
    throw new DomainError("INVALID_INPUT", "State transition reason must not be empty.", {
      details: { from: attempt.status, to: input.to },
    });
  }

  const transitionRecord: AttemptStateTransitionRecord = {
    from: attempt.status,
    to: input.to,
    reason: input.reason,
    actor: input.actor,
    timestamp: input.timestamp,
    ...(input.metadata !== undefined ? { metadata: input.metadata } : {}),
  };

  const isReconciliationStep = attempt.status === "UNKNOWN" || input.to === "UNKNOWN";

  return {
    ...attempt,
    status: input.to,
    quoteId: input.quoteId !== undefined ? input.quoteId : attempt.quoteId,
    txBodyHash: input.txBodyHash !== undefined ? input.txBodyHash : attempt.txBodyHash,
    expectedTxHash:
      input.expectedTxHash !== undefined ? input.expectedTxHash : attempt.expectedTxHash,
    ledgerSequence:
      input.ledgerSequence !== undefined ? input.ledgerSequence : attempt.ledgerSequence,
    lastErrorCode: input.lastErrorCode !== undefined ? input.lastErrorCode : attempt.lastErrorCode,
    reconciliationAttempts: isReconciliationStep
      ? attempt.reconciliationAttempts + 1
      : attempt.reconciliationAttempts,
    updatedAt: input.timestamp,
    history: [...attempt.history, transitionRecord],
  };
}

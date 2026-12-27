import { randomUUID } from "node:crypto";
import type {
  AttemptLeaseStore,
  AttemptRepository,
  QuoteRepository,
  ReceiptRepository,
  StellarSubmitterPort,
} from "@/core/ports";
import type { PostgresWorkerRepository } from "@/db";
import { isTerminalAttemptStatus, transitionRecoveryAttempt } from "@/domain";
import { CoreOrchestrationError, isCoreOrchestrationError } from "./errors";
import { withAttemptLease } from "./idempotency";
import { createStructuredLogger, redactSensitiveString, type StructuredLogger } from "./logger";
import { reconcileAttemptByHash, reconcileSelfRecoveryAttemptByHash } from "./reconciliation";
import { requireOperationalCapability } from "./security-middleware";

export function computeRetryBackoffMs(
  attemptCount: number,
  baseDelayMs = 2_000,
  maxDelayMs = 300_000,
): number {
  const exp = Math.min(attemptCount, 12);
  const raw = baseDelayMs * 2 ** exp;
  return Math.min(raw, maxDelayMs);
}

export function isRetryableReconciliationError(error: unknown): boolean {
  if (isCoreOrchestrationError(error)) {
    return error.retryable;
  }
  return true;
}

export interface ReconciliationWorkerDeps {
  readonly workerId?: string | undefined;
  readonly workerRepo: PostgresWorkerRepository;
  readonly attempts: AttemptRepository;
  readonly quotes: QuoteRepository;
  readonly receipts: ReceiptRepository;
  readonly leases: AttemptLeaseStore;
  readonly submitter: StellarSubmitterPort;
  readonly onReservationConsumed: (quoteId: string) => Promise<unknown>;
  readonly onAuditEvent?:
    | ((input: {
        readonly actorType: string;
        readonly action: string;
        readonly resourceType: string;
        readonly resourceId: string;
        readonly safeMetadata?: Record<string, string | number | boolean | null>;
      }) => Promise<unknown>)
    | undefined;
  readonly pollIntervalMs?: number | undefined;
  readonly batchSize?: number | undefined;
  readonly maxRetries?: number | undefined;
  readonly lockTtlMs?: number | undefined;
  readonly baseRetryDelayMs?: number | undefined;
  readonly logger?: StructuredLogger | undefined;
  readonly now?: (() => Date) | undefined;
}

export interface WorkerTickSummary {
  readonly expiredQuotesProcessed: number;
  readonly expiredQuotesReleased: number;
  readonly jobsClaimed: number;
  readonly jobsConfirmed: number;
  readonly jobsFailed: number;
  readonly jobsRescheduled: number;
}

export function createReconciliationWorker(deps: ReconciliationWorkerDeps) {
  const workerId = deps.workerId ?? `worker_${randomUUID().slice(0, 8)}`;
  const pollIntervalMs = deps.pollIntervalMs ?? 5_000;
  const batchSize = deps.batchSize ?? 10;
  const maxRetries = deps.maxRetries ?? 8;
  const lockTtlMs = deps.lockTtlMs ?? 30_000;
  const baseRetryDelayMs = deps.baseRetryDelayMs ?? 2_000;
  const logger = deps.logger ?? createStructuredLogger();
  const getNow = deps.now ?? (() => new Date());

  let running = false;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let activeTickPromise: Promise<WorkerTickSummary> | null = null;
  let lastTickAt: string | null = null;
  let lastError: string | null = null;
  let lastMaintenanceAtMs = 0;
  const maintenanceIntervalMs = 60_000;

  async function processSingleJob(job: {
    readonly id: string;
    readonly attemptId: string;
    readonly expectedTxHash: string;
    readonly attemptCount: number;
  }): Promise<"CONFIRMED" | "FAILED" | "RESCHEDULED"> {
    const now = getNow();
    const nowIso = now.toISOString();

    logger.info("reconciliation_job_acquired", {
      workerId,
      jobId: job.id,
      attemptId: job.attemptId,
    });

    const attempt = await deps.attempts.getById(job.attemptId);
    if (!attempt) {
      await deps.workerRepo.markJobFailed(job.id, "ATTEMPT_NOT_FOUND");
      return "FAILED";
    }

    if (isTerminalAttemptStatus(attempt.status)) {
      await deps.workerRepo.markJobCompleted(job.id);
      return attempt.status === "CONFIRMED" ? "CONFIRMED" : "FAILED";
    }

    if (!attempt.quoteId) {
      const route = (attempt as { recoveryRoute?: string }).recoveryRoute;
      if (route !== "DIRECT_CLAIM" && route !== "SELF_FUNDED_TRUSTLINE_AND_CLAIM") {
        await deps.workerRepo.markJobFailed(job.id, "QUOTE_MISSING");
        return "FAILED";
      }

      logger.info("reconciliation_attempt_started", {
        workerId,
        jobId: job.id,
        attemptId: attempt.attemptId,
        recoveryRoute: route,
      });

      try {
        const result = await withAttemptLease(deps.leases, attempt.attemptId, () =>
          reconcileSelfRecoveryAttemptByHash({
            attempt,
            recoveryRoute: route,
            submitter: deps.submitter,
            attempts: deps.attempts,
            receipts: deps.receipts,
            now: () => nowIso,
          }),
        );
        if (result.attempt.status === "CONFIRMED") {
          await deps.workerRepo.markJobCompleted(job.id);
          return "CONFIRMED";
        }
        if (result.attempt.status === "FAILED") {
          await deps.workerRepo.markJobCompleted(job.id);
          return "FAILED";
        }
        const nextRunAt = new Date(
          now.getTime() + computeRetryBackoffMs(job.attemptCount, baseRetryDelayMs),
        );
        await deps.workerRepo.scheduleJobRetry(
          job.id,
          nextRunAt,
          result.attempt.lastErrorCode ?? "TX_NOT_FOUND_YET",
        );
        return "RESCHEDULED";
      } catch (error) {
        const msg = redactSensitiveString(
          error instanceof Error ? error.message : "Self-recovery reconciliation failed.",
        );
        await deps.workerRepo.scheduleJobRetry(
          job.id,
          new Date(now.getTime() + computeRetryBackoffMs(job.attemptCount, baseRetryDelayMs)),
          msg,
        );
        return "RESCHEDULED";
      }
    }

    const quote = await deps.quotes.getById(attempt.quoteId);
    if (!quote) {
      await deps.workerRepo.markJobFailed(job.id, "QUOTE_NOT_FOUND");
      return "FAILED";
    }

    logger.info("reconciliation_attempt_started", {
      workerId,
      jobId: job.id,
      attemptId: attempt.attemptId,
      quoteId: quote.quoteId,
    });

    try {
      const result = await withAttemptLease(deps.leases, attempt.attemptId, () =>
        reconcileAttemptByHash({
          attempt,
          quote,
          submitter: deps.submitter,
          attempts: deps.attempts,
          receipts: deps.receipts,
          now: nowIso,
        }),
      );

      if (result.attempt.status === "CONFIRMED") {
        logger.info("transaction_found", {
          jobId: job.id,
          attemptId: attempt.attemptId,
          txHash: result.receipt?.txHash,
        });
        logger.info("transaction_confirmed", {
          jobId: job.id,
          attemptId: attempt.attemptId,
          ledgerSequence: result.attempt.ledgerSequence,
        });
        logger.info("receipt_verified", {
          jobId: job.id,
          attemptId: attempt.attemptId,
          receiptId: result.receipt?.receiptId,
        });
        await deps.onReservationConsumed(quote.quoteId);
        logger.info("inventory_consumed", {
          jobId: job.id,
          attemptId: attempt.attemptId,
          quoteId: quote.quoteId,
        });
        await deps.onAuditEvent?.({
          actorType: "RECONCILER",
          action: "RECONCILIATION_CONFIRMED",
          resourceType: "ATTEMPT",
          resourceId: attempt.attemptId,
          safeMetadata: { jobId: job.id, quoteId: quote.quoteId },
        });
        await deps.workerRepo.markJobCompleted(job.id);
        return "CONFIRMED";
      }

      if (result.attempt.status === "FAILED") {
        const isMismatch = result.attempt.lastErrorCode === "SETTLEMENT_MISMATCH";
        logger.warn(isMismatch ? "receipt_verification_failed" : "transaction_failed", {
          jobId: job.id,
          attemptId: attempt.attemptId,
          reasonCode: result.attempt.lastErrorCode,
        });
        await deps.onAuditEvent?.({
          actorType: "RECONCILER",
          action: isMismatch ? "RECEIPT_VERIFICATION_FAILED" : "RECONCILIATION_TX_FAILED",
          resourceType: "ATTEMPT",
          resourceId: attempt.attemptId,
          safeMetadata: {
            jobId: job.id,
            lastErrorCode: result.attempt.lastErrorCode ?? "FAILED",
          },
        });
        if (isMismatch) {
          await deps.workerRepo.markJobFailed(job.id, "SETTLEMENT_MISMATCH");
        } else {
          await deps.workerRepo.markJobCompleted(job.id);
        }
        return "FAILED";
      }

      // Still UNKNOWN
      logger.info("transaction_still_unknown", {
        jobId: job.id,
        attemptId: attempt.attemptId,
        attemptCount: job.attemptCount + 1,
      });

      if (job.attemptCount + 1 >= maxRetries) {
        const failed = {
          ...transitionRecoveryAttempt(result.attempt, {
            to: "FAILED",
            reason: `Reconciliation exceeded maximum retries (${maxRetries}).`,
            actor: "RECONCILER",
            timestamp: nowIso,
            lastErrorCode: "RECONCILIATION_MAX_RETRIES_EXCEEDED",
          }),
          draftTxXdr: result.attempt.draftTxXdr,
          recipientSignedTxXdr: result.attempt.recipientSignedTxXdr,
          signedTxXdr: result.attempt.signedTxXdr,
        };
        await deps.attempts.save(failed);
        await deps.workerRepo.markJobFailed(job.id, "RECONCILIATION_MAX_RETRIES_EXCEEDED");
        await deps.onAuditEvent?.({
          actorType: "RECONCILER",
          action: "RECONCILIATION_MAX_RETRIES_EXCEEDED",
          resourceType: "ATTEMPT",
          resourceId: attempt.attemptId,
          safeMetadata: { jobId: job.id, maxRetries },
        });
        return "FAILED";
      }

      const delayMs = computeRetryBackoffMs(job.attemptCount, baseRetryDelayMs);
      await deps.workerRepo.scheduleJobRetry(
        job.id,
        new Date(now.getTime() + delayMs),
        "TX_NOT_YET_OBSERVED",
      );
      return "RESCHEDULED";
    } catch (error) {
      const safeError = redactSensitiveString(
        error instanceof Error ? error.message : "Reconciliation error",
      );
      const retryable = isRetryableReconciliationError(error);

      logger.warn("horizon_unavailable", {
        jobId: job.id,
        attemptId: attempt.attemptId,
        error: safeError,
        retryable,
      });

      if (!retryable || job.attemptCount + 1 >= maxRetries) {
        if (!isTerminalAttemptStatus(attempt.status)) {
          const failed = {
            ...transitionRecoveryAttempt(attempt, {
              to: "FAILED",
              reason: retryable ? `Reconciliation failed after ${maxRetries} attempts.` : safeError,
              actor: "RECONCILER",
              timestamp: nowIso,
              lastErrorCode:
                error instanceof CoreOrchestrationError ? error.code : "RECONCILIATION_FAILED",
            }),
            draftTxXdr: attempt.draftTxXdr,
            recipientSignedTxXdr: attempt.recipientSignedTxXdr,
            signedTxXdr: attempt.signedTxXdr,
          };
          await deps.attempts.save(failed);
        }
        await deps.workerRepo.markJobFailed(job.id, safeError);
        return "FAILED";
      }

      const delayMs = computeRetryBackoffMs(job.attemptCount, baseRetryDelayMs);
      await deps.workerRepo.scheduleJobRetry(job.id, new Date(now.getTime() + delayMs), safeError);
      return "RESCHEDULED";
    }
  }

  async function runOnce(): Promise<WorkerTickSummary> {
    requireOperationalCapability("RECONCILIATION");
    if (activeTickPromise) {
      return activeTickPromise;
    }

    activeTickPromise = (async () => {
      const now = getNow();
      lastTickAt = now.toISOString();

      logger.info("quote_expiry_sweep_started", { workerId });
      const sweep = await deps.workerRepo.sweepExpiredQuotes(batchSize, now);
      if (sweep.processedCount > 0) {
        logger.info("quote_expired", {
          workerId,
          processedCount: sweep.processedCount,
          releasedCount: sweep.releasedCount,
        });
      }
      if (sweep.releasedCount > 0) {
        logger.info("inventory_released", {
          workerId,
          releasedCount: sweep.releasedCount,
        });
      }

      const orphanedEnqueued =
        (await deps.workerRepo.enqueueOrphanedSubmittedAttempts?.(30_000, batchSize, now)) ?? 0;
      if (orphanedEnqueued > 0) {
        logger.warn("orphaned_attempts_enqueued", {
          workerId,
          count: orphanedEnqueued,
        });
      }

      const jobs = await deps.workerRepo.claimDueJobs(workerId, batchSize, lockTtlMs, now);
      let jobsConfirmed = 0;
      let jobsFailed = 0;
      let jobsRescheduled = 0;

      for (const job of jobs) {
        const outcome = await processSingleJob(job);
        if (outcome === "CONFIRMED") jobsConfirmed += 1;
        else if (outcome === "FAILED") jobsFailed += 1;
        else jobsRescheduled += 1;
      }

      if (
        deps.workerRepo.cleanupExpiredOperationalRecords &&
        now.getTime() - lastMaintenanceAtMs >= maintenanceIntervalMs
      ) {
        lastMaintenanceAtMs = now.getTime();
        const cleaned = await deps.workerRepo.cleanupExpiredOperationalRecords(100, now);
        const totalCleaned =
          cleaned.rateLimitBuckets +
          cleaned.authChallenges +
          cleaned.authSessions +
          cleaned.idempotencyRecords +
          cleaned.attemptLeases;
        if (totalCleaned > 0) {
          logger.info("database_maintenance_cleaned", { workerId, ...cleaned });
        }
      }

      lastError = null;
      return {
        expiredQuotesProcessed: sweep.processedCount,
        expiredQuotesReleased: sweep.releasedCount,
        jobsClaimed: jobs.length,
        jobsConfirmed,
        jobsFailed,
        jobsRescheduled,
      };
    })();

    try {
      return await activeTickPromise;
    } catch (error) {
      lastError = redactSensitiveString(
        error instanceof Error ? error.message : "Worker tick failed.",
      );
      logger.error("worker_tick_error", { workerId, error: lastError });
      throw error;
    } finally {
      activeTickPromise = null;
    }
  }

  function scheduleNext() {
    if (!running) return;
    timer = setTimeout(() => {
      void runOnce()
        .catch(() => {
          // Logged in runOnce
        })
        .finally(() => {
          scheduleNext();
        });
    }, pollIntervalMs);
  }

  return {
    runOnce,

    start() {
      if (running) return;
      running = true;
      logger.info("worker_started", { workerId, pollIntervalMs, batchSize, maxRetries });
      scheduleNext();
    },

    async stop() {
      running = false;
      if (timer) {
        clearTimeout(timer);
        timer = null;
      }
      if (activeTickPromise) {
        await activeTickPromise.catch(() => undefined);
      }
      logger.info("worker_stopped", { workerId });
    },

    getStatus() {
      return {
        workerId,
        running,
        inFlight: activeTickPromise !== null,
        lastTickAt,
        lastError,
      };
    },
  };
}

import type { PrismaClient } from "@prisma/client";
import { mapDatabaseError } from "./errors";
import { createPostgresProviderInventoryService } from "./provider-catalog";

export interface ClaimedReconciliationJob {
  readonly id: string;
  readonly attemptId: string;
  readonly expectedTxHash: string;
  readonly status: string;
  readonly attemptCount: number;
  readonly nextRunAt: Date;
  readonly lockedBy: string | null;
  readonly lockedUntil: Date | null;
  readonly lastError: string | null;
}

export function createPostgresWorkerRepository(prisma: PrismaClient) {
  const inventoryService = createPostgresProviderInventoryService(prisma);

  return {
    /**
     * Atomically claims due reconciliation jobs using PostgreSQL FOR UPDATE SKIP LOCKED.
     * Supports crash recovery when lockedUntil <= now.
     */
    async claimDueJobs(
      workerId: string,
      limit: number,
      lockTtlMs: number,
      now: Date = new Date(),
    ): Promise<readonly ClaimedReconciliationJob[]> {
      const lockedUntil = new Date(now.getTime() + lockTtlMs);
      try {
        return await prisma.$queryRaw<ClaimedReconciliationJob[]>`
          UPDATE "reconciliation_jobs"
          SET
            "status" = 'LOCKED',
            "locked_by" = ${workerId},
            "locked_until" = ${lockedUntil}::timestamptz,
            "updated_at" = NOW()
          WHERE "id" IN (
            SELECT "id"
            FROM "reconciliation_jobs"
            WHERE "status" IN ('PENDING', 'LOCKED')
              AND "next_run_at" <= ${now}::timestamptz
              AND ("locked_until" IS NULL OR "locked_until" <= ${now}::timestamptz)
            ORDER BY "next_run_at" ASC
            LIMIT ${limit}
            FOR UPDATE SKIP LOCKED
          )
          RETURNING
            "id",
            "attempt_id" AS "attemptId",
            "expected_tx_hash" AS "expectedTxHash",
            "status",
            "attempt_count" AS "attemptCount",
            "next_run_at" AS "nextRunAt",
            "locked_by" AS "lockedBy",
            "locked_until" AS "lockedUntil",
            "last_error" AS "lastError"
        `;
      } catch (error) {
        throw mapDatabaseError(error, "Failed to claim due reconciliation jobs.");
      }
    },

    async markJobCompleted(jobId: string): Promise<void> {
      try {
        await prisma.reconciliationJob.update({
          where: { id: jobId },
          data: {
            status: "COMPLETED",
            lockedBy: null,
            lockedUntil: null,
          },
        });
      } catch (error) {
        throw mapDatabaseError(error, "Failed to mark reconciliation job completed.");
      }
    },

    async markJobFailed(jobId: string, lastError: string): Promise<void> {
      try {
        await prisma.reconciliationJob.update({
          where: { id: jobId },
          data: {
            status: "FAILED",
            lastError,
            lockedBy: null,
            lockedUntil: null,
          },
        });
      } catch (error) {
        throw mapDatabaseError(error, "Failed to mark reconciliation job failed.");
      }
    },

    async scheduleJobRetry(jobId: string, nextRunAt: Date, lastError: string): Promise<void> {
      try {
        await prisma.reconciliationJob.update({
          where: { id: jobId },
          data: {
            status: "PENDING",
            attemptCount: { increment: 1 },
            nextRunAt,
            lastError,
            lockedBy: null,
            lockedUntil: null,
          },
        });
      } catch (error) {
        throw mapDatabaseError(error, "Failed to schedule reconciliation job retry.");
      }
    },

    /**
     * Sweeps expired ACTIVE quotes atomically using FOR UPDATE SKIP LOCKED,
     * marks them EXPIRED, releases their inventory reservation once, and logs an audit event.
     */
    async sweepExpiredQuotes(
      batchSize = 50,
      now: Date = new Date(),
    ): Promise<{ readonly processedCount: number; readonly releasedCount: number }> {
      try {
        const expiredQuotes = await prisma.$transaction(async (tx) => {
          const rows = await tx.$queryRaw<{ id: string }[]>`
            UPDATE "quotes"
            SET "status" = 'EXPIRED', "updated_at" = NOW()
            WHERE "id" IN (
              SELECT "id"
              FROM "quotes"
              WHERE "status" = 'ACTIVE'
                AND "expires_at" <= ${now}::timestamptz
              ORDER BY "expires_at" ASC
              LIMIT ${batchSize}
              FOR UPDATE SKIP LOCKED
            )
            RETURNING "id"
          `;

          if (rows.length > 0) {
            await tx.auditLog.createMany({
              data: rows.map((r) => ({
                actorType: "SYSTEM",
                action: "QUOTE_EXPIRED_SWEPT",
                resourceType: "QUOTE",
                resourceId: r.id,
                safeMetadata: { sweptAt: now.toISOString() },
              })),
            });
          }

          return rows;
        });

        let releasedCount = 0;
        for (const q of expiredQuotes) {
          const released = await inventoryService.releaseReservationByQuoteId(
            q.id,
            "QUOTE_EXPIRED_SWEEP",
          );
          if (released) {
            releasedCount += 1;
          }
        }

        return { processedCount: expiredQuotes.length, releasedCount };
      } catch (error) {
        throw mapDatabaseError(error, "Failed to sweep expired quotes.");
      }
    },

    /**
     * Discovers orphaned SUBMITTED or UNKNOWN attempts (e.g., after a process crash
     * between broadcasting to Horizon and enqueueing a ReconciliationJob) and creates
     * PENDING reconciliation jobs idempotently.
     */
    async enqueueOrphanedSubmittedAttempts(
      staleAfterMs = 30_000,
      limit = 20,
      now: Date = new Date(),
    ): Promise<number> {
      const staleCutoff = new Date(now.getTime() - staleAfterMs);
      try {
        return await prisma.$executeRaw`
          INSERT INTO "reconciliation_jobs" (
            "id",
            "attempt_id",
            "expected_tx_hash",
            "status",
            "attempt_count",
            "next_run_at",
            "created_at",
            "updated_at"
          )
          SELECT
            'rj_orphan_' || a."id",
            a."id",
            a."expected_tx_hash",
            'PENDING',
            0,
            ${now}::timestamptz,
            ${now}::timestamptz,
            ${now}::timestamptz
          FROM "attempts" AS a
          WHERE a."status" IN ('SUBMITTED', 'UNKNOWN')
            AND a."expected_tx_hash" IS NOT NULL
            AND a."updated_at" <= ${staleCutoff}::timestamptz
            AND NOT EXISTS (
              SELECT 1 FROM "reconciliation_jobs" AS rj
              WHERE rj."attempt_id" = a."id"
            )
          ORDER BY a."updated_at" ASC
          LIMIT ${limit}
          ON CONFLICT ("attempt_id") DO NOTHING
        `;
      } catch (error) {
        throw mapDatabaseError(error, "Failed to enqueue orphaned submitted attempts.");
      }
    },

    /**
     * Bounded, lock-safe cleanup of expired ephemeral operational records.
     * Never deletes receipts, audit_logs, quotes, attempts, reservations, or reconciliation_jobs.
     */
    async cleanupExpiredOperationalRecords(
      batchSize = 100,
      now: Date = new Date(),
    ): Promise<{
      readonly rateLimitBuckets: number;
      readonly authChallenges: number;
      readonly authSessions: number;
      readonly idempotencyRecords: number;
      readonly attemptLeases: number;
    }> {
      const oneHourAgo = new Date(now.getTime() - 3_600_000);
      const twentyFourHoursAgo = new Date(now.getTime() - 86_400_000);
      try {
        const rateLimitBuckets = await prisma.$executeRaw`
          DELETE FROM "rate_limit_buckets"
          WHERE "bucket_key" IN (
            SELECT "bucket_key" FROM "rate_limit_buckets"
            WHERE "reset_at" <= ${now}::timestamptz
            LIMIT ${batchSize}
            FOR UPDATE SKIP LOCKED
          )
        `;
        const authChallenges = await prisma.$executeRaw`
          DELETE FROM "auth_challenges"
          WHERE "id" IN (
            SELECT "id" FROM "auth_challenges"
            WHERE "expires_at" <= ${oneHourAgo}::timestamptz
            LIMIT ${batchSize}
            FOR UPDATE SKIP LOCKED
          )
        `;
        const authSessions = await prisma.$executeRaw`
          DELETE FROM "auth_sessions"
          WHERE "id" IN (
            SELECT "id" FROM "auth_sessions"
            WHERE ("revoked_at" IS NOT NULL AND "revoked_at" <= ${twentyFourHoursAgo}::timestamptz)
               OR "expires_at" <= ${twentyFourHoursAgo}::timestamptz
            LIMIT ${batchSize}
            FOR UPDATE SKIP LOCKED
          )
        `;
        const idempotencyRecords = await prisma.$executeRaw`
          DELETE FROM "idempotency_records"
          WHERE "id" IN (
            SELECT "id" FROM "idempotency_records"
            WHERE "expires_at" <= ${now}::timestamptz
            LIMIT ${batchSize}
            FOR UPDATE SKIP LOCKED
          )
        `;
        const attemptLeases = await prisma.$executeRaw`
          DELETE FROM "attempt_leases"
          WHERE "id" IN (
            SELECT "id" FROM "attempt_leases"
            WHERE "status" <> 'ACTIVE'
              AND "expires_at" <= ${oneHourAgo}::timestamptz
            LIMIT ${batchSize}
            FOR UPDATE SKIP LOCKED
          )
        `;
        return {
          rateLimitBuckets,
          authChallenges,
          authSessions,
          idempotencyRecords,
          attemptLeases,
        };
      } catch (error) {
        throw mapDatabaseError(error, "Failed to clean up expired operational records.");
      }
    },
  };
}

export type PostgresWorkerRepository = ReturnType<typeof createPostgresWorkerRepository>;

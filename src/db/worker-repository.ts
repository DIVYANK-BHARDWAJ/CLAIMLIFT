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
  };
}

export type PostgresWorkerRepository = ReturnType<typeof createPostgresWorkerRepository>;

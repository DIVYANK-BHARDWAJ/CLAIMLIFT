import type { PrismaClient } from "@prisma/client";
import type { RateLimitConsumeResult, RateLimitStore } from "@/core/rate-limit";
import { mapDatabaseError } from "./errors";

/**
 * Production PostgreSQL-backed rate-limit store.
 * Works across multiple application instances via atomic UPSERT on rate_limit_buckets.
 * Tradeoff: adds one fast indexed PK upsert per rate-limited check; avoids needing Redis in MVP.
 */
export function createPostgresRateLimitStore(prisma: PrismaClient): RateLimitStore {
  return {
    async consume(
      bucketKey: string,
      limit: number,
      windowMs: number,
      now: Date = new Date(),
    ): Promise<RateLimitConsumeResult> {
      const nextResetAt = new Date(now.getTime() + windowMs);
      try {
        const rows = await prisma.$queryRaw<{ count: number; resetAt: Date }[]>`
          INSERT INTO "rate_limit_buckets" ("bucket_key", "count", "reset_at", "updated_at")
          VALUES (${bucketKey}, 1, ${nextResetAt}, ${now})
          ON CONFLICT ("bucket_key") DO UPDATE
          SET
            "count" = CASE
              WHEN "rate_limit_buckets"."reset_at" <= ${now} THEN 1
              ELSE "rate_limit_buckets"."count" + 1
            END,
            "reset_at" = CASE
              WHEN "rate_limit_buckets"."reset_at" <= ${now} THEN ${nextResetAt}
              ELSE "rate_limit_buckets"."reset_at"
            END,
            "updated_at" = ${now}
          RETURNING "count", "reset_at" AS "resetAt"
        `;

        const row = rows[0];
        if (!row) {
          throw new Error("Rate limit bucket upsert returned no row.");
        }

        const retryAfterSeconds = Math.max(
          1,
          Math.ceil((row.resetAt.getTime() - now.getTime()) / 1000),
        );

        return {
          allowed: row.count <= limit,
          count: row.count,
          limit,
          resetAt: row.resetAt,
          retryAfterSeconds,
        };
      } catch (error) {
        throw mapDatabaseError(error, "Rate limiter backend unavailable.");
      }
    },

    async purgeExpired(now: Date = new Date()): Promise<number> {
      const res = await prisma.rateLimitBucket.deleteMany({
        where: { resetAt: { lte: now } },
      });
      return res.count;
    },
  };
}

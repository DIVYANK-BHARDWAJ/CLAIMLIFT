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
      const results = await this.consumeMany!([bucketKey], limit, windowMs, now);
      const row = results[0];
      if (!row) {
        throw new Error("Rate limit bucket upsert returned no row.");
      }
      return row;
    },

    async consumeMany(
      bucketKeys: readonly string[],
      limit: number,
      windowMs: number,
      now: Date = new Date(),
    ): Promise<readonly RateLimitConsumeResult[]> {
      if (bucketKeys.length === 0) return [];
      const nextResetAt = new Date(now.getTime() + windowMs);
      const keys = [...bucketKeys];
      try {
        const rows = await prisma.$queryRaw<{ bucketKey: string; count: number; resetAt: Date }[]>`
          INSERT INTO "rate_limit_buckets" ("bucket_key", "count", "reset_at", "updated_at")
          SELECT k, 1, ${nextResetAt}::timestamptz, ${now}::timestamptz
          FROM UNNEST(${keys}::text[]) AS k
          ON CONFLICT ("bucket_key") DO UPDATE
          SET
            "count" = CASE
              WHEN "rate_limit_buckets"."reset_at" <= ${now}::timestamptz THEN 1
              ELSE "rate_limit_buckets"."count" + 1
            END,
            "reset_at" = CASE
              WHEN "rate_limit_buckets"."reset_at" <= ${now}::timestamptz THEN ${nextResetAt}::timestamptz
              ELSE "rate_limit_buckets"."reset_at"
            END,
            "updated_at" = ${now}::timestamptz
          RETURNING "bucket_key" AS "bucketKey", "count", "reset_at" AS "resetAt"
        `;

        return rows.map((row) => ({
          allowed: row.count <= limit,
          count: row.count,
          limit,
          resetAt: row.resetAt,
          retryAfterSeconds: Math.max(1, Math.ceil((row.resetAt.getTime() - now.getTime()) / 1000)),
        }));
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

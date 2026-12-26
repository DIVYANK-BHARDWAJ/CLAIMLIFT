import { NextRequest } from "next/server";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  enforceRateLimit,
  getHealthStatus,
  RateLimitExceededError,
  resetReadinessHorizonCacheForTests,
} from "@/core";
import { createPostgresRateLimitStore, getPrismaClient } from "@/db";

describe("Performance: Horizon readiness cache & batched PostgreSQL rate limiter", () => {
  const prisma = getPrismaClient();

  beforeAll(async () => {
    await prisma.$connect();
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  beforeEach(async () => {
    resetReadinessHorizonCacheForTests();
    await prisma.rateLimitBucket.deleteMany({ where: { bucketKey: { startsWith: "ip:" } } });
  });

  it("1-8. caches Horizon readiness within TTL, deduplicates concurrent misses, expires cleanly, and preserves DB/Horizon 503", async () => {
    let horizonCalls = 0;
    let horizonHealthy = true;

    const checkDb = async () => true;
    const checkHorizon = async () => {
      horizonCalls += 1;
      await new Promise((r) => setTimeout(r, 25));
      return horizonHealthy;
    };

    // 5. Concurrent cache misses create only ONE Horizon request
    const concurrent = await Promise.all(
      Array.from({ length: 20 }, () =>
        getHealthStatus({
          checkDependencies: true,
          checkDb,
          checkHorizon,
          horizonCacheTtlMs: 8_000,
          nowMs: 1_000_000,
        }),
      ),
    );
    expect(horizonCalls).toBe(1);
    expect(concurrent.every((r) => r.ready === true)).toBe(true);

    // 2. Repeated requests within TTL reuse cached result
    const cachedRes = await getHealthStatus({
      checkDependencies: true,
      checkDb,
      checkHorizon,
      horizonCacheTtlMs: 8_000,
      nowMs: 1_004_000,
    });
    expect(horizonCalls).toBe(1);
    expect(cachedRes.horizonCache?.cached).toBe(true);
    expect(cachedRes.horizonCache?.ageMs).toBe(4_000);
    expect(cachedRes.worker?.enabled).toBe(true);

    // 3, 4 & 7. Cache expiration triggers fresh check; Horizon outage returns ready=false (503)
    horizonHealthy = false;
    const expiredRes = await getHealthStatus({
      checkDependencies: true,
      checkDb,
      checkHorizon,
      horizonCacheTtlMs: 8_000,
      nowMs: 1_009_000,
    });
    expect(horizonCalls).toBe(2);
    expect(expiredRes.ready).toBe(false);
    expect(expiredRes.dependencies?.horizon).toBe("unavailable");
    expect(expiredRes.dependencies?.database).toBe("ok");

    // 6. Database failure remains 503 even when Horizon is cached ok
    resetReadinessHorizonCacheForTests();
    horizonHealthy = true;
    const dbDownRes = await getHealthStatus({
      checkDependencies: true,
      checkDb: async () => false,
      checkHorizon,
      horizonCacheTtlMs: 8_000,
      nowMs: 1_020_000,
    });
    expect(dbDownRes.ready).toBe(false);
    expect(dbDownRes.dependencies?.database).toBe("unavailable");
  });

  it("Part 2. PostgreSQL consumeMany batches IP, session, and recipient buckets atomically with Retry-After and fail-closed", async () => {
    const store = createPostgresRateLimitStore(prisma);
    const req = new NextRequest("http://localhost:3000/api/v1/quotes", {
      method: "POST",
      headers: { "x-forwarded-for": "198.51.100.44" },
    });
    const session = {
      sessionId: "sess_perf_batch_1",
      publicKey: "GAIKNTADMMSHV76RWY65M3D3WCB22IBWURMEZEUZTEIEVES4IPZJT6NR",
      actorType: "RECIPIENT" as const,
      providerId: null,
      issuedAt: new Date().toISOString(),
      expiresAt: new Date(Date.now() + 600_000).toISOString(),
    };

    const batchRes = await store.consumeMany!(
      ["ip:batchtest1", "sess:batchtest1", "rcpt:batchtest1"],
      5,
      60_000,
    );
    expect(batchRes).toHaveLength(3);
    expect(batchRes.every((r) => r.allowed && r.count === 1)).toBe(true);

    // Concurrent calls up to AUTH_CHALLENGE limit (10)
    const results = await Promise.allSettled(
      Array.from({ length: 14 }, () =>
        enforceRateLimit(req, {
          category: "AUTH_CHALLENGE",
          session,
          store,
        }),
      ),
    );
    const okCount = results.filter((r) => r.status === "fulfilled").length;
    const rejected = results.filter((r) => r.status === "rejected");
    expect(okCount).toBe(10);
    expect(rejected.length).toBe(4);
    for (const r of rejected) {
      expect(r.reason).toBeInstanceOf(RateLimitExceededError);
      expect((r.reason as RateLimitExceededError).retryAfterSeconds).toBeGreaterThan(0);
    }

    // Fail-closed behavior on sensitive category when store fails
    const brokenStore = {
      consume: async () => {
        throw new Error("DB_DOWN");
      },
      consumeMany: async () => {
        throw new Error("DB_DOWN");
      },
    };
    await expect(
      enforceRateLimit(req, { category: "QUOTE_CREATE", session, store: brokenStore }),
    ).rejects.toMatchObject({ code: "RATE_LIMITER_UNAVAILABLE", httpStatus: 503 });
  });
});

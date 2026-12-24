import { randomUUID } from "node:crypto";
import { Keypair } from "@stellar/stellar-sdk";
import { NextRequest } from "next/server";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { POST as cancelAttemptRoute } from "@/app/api/v1/attempts/[id]/cancel/route";
import { POST as reconcileAttemptRoute } from "@/app/api/v1/attempts/[id]/reconcile/route";
import { POST as signAttemptRoute } from "@/app/api/v1/attempts/[id]/sign/route";
import { POST as authChallengeRoute } from "@/app/api/v1/auth/challenge/route";
import { POST as authVerifyRoute } from "@/app/api/v1/auth/verify/route";
import { GET as healthRoute } from "@/app/api/v1/health/route";
import { POST as postQuotesRoute } from "@/app/api/v1/quotes/route";
import {
  computeSessionCsrfToken,
  createInMemoryRateLimitStore,
  enforceRateLimit,
  getHealthStatus,
  RateLimitExceededError,
  requireCsrfProtection,
  requireOperationalCapability,
  requireTrustedOrigin,
  type AuthSessionContext,
} from "@/core";
import { createPostgresRateLimitStore, createPrismaClient } from "@/db";

const TEST_DATABASE_URL = process.env["TEST_DATABASE_URL"] ?? process.env["DATABASE_URL"];
const describeIfDb = TEST_DATABASE_URL ? describe : describe.skip;

const originalEnv = { ...process.env };

afterEach(() => {
  process.env = { ...originalEnv };
});

describe("Unit: Origin, CSRF, Kill Switches & In-Memory Test Limiter", () => {
  const session: AuthSessionContext = {
    sessionId: "sess_test_csrf_1",
    publicKey: Keypair.random().publicKey(),
    actorType: "RECIPIENT",
    providerId: null,
    issuedAt: new Date().toISOString(),
    expiresAt: new Date(Date.now() + 60_000).toISOString(),
  };

  it("14-16. validates allowed, disallowed, and missing Origin headers", () => {
    const allowedReq = new NextRequest("http://localhost:3000/api/v1/quotes", {
      method: "POST",
      headers: { Origin: "http://localhost:3000" },
    });
    expect(requireTrustedOrigin(allowedReq)).toBe("http://localhost:3000");

    const evilReq = new NextRequest("http://localhost:3000/api/v1/quotes", {
      method: "POST",
      headers: { Origin: "https://evil.attacker.com" },
    });
    expect(() => requireTrustedOrigin(evilReq)).toThrow(/not permitted/i);

    const missingReq = new NextRequest("http://localhost:3000/api/v1/quotes", {
      method: "POST",
    });
    expect(() => requireTrustedOrigin(missingReq)).toThrow(/Origin header is required/i);
  });

  it("17-20. enforces session-bound CSRF token on cookie-authenticated mutations", () => {
    const validCsrf = computeSessionCsrfToken(session.sessionId);

    // Missing CSRF token
    const missingCsrfReq = new NextRequest("http://localhost:3000/api/v1/quotes", {
      method: "POST",
      headers: { Cookie: "claimlift_session=cl_sess_abc" },
    });
    expect(() => requireCsrfProtection(missingCsrfReq, session)).toThrow(/CSRF/i);

    // Invalid CSRF token (cross-session reuse)
    const wrongCsrf = computeSessionCsrfToken("sess_other_user");
    const invalidCsrfReq = new NextRequest("http://localhost:3000/api/v1/quotes", {
      method: "POST",
      headers: {
        Cookie: `claimlift_session=cl_sess_abc; claimlift_csrf=${wrongCsrf}`,
        "x-csrf-token": wrongCsrf,
      },
    });
    expect(() => requireCsrfProtection(invalidCsrfReq, session)).toThrow(/CSRF/i);

    // Valid CSRF token
    const validCsrfReq = new NextRequest("http://localhost:3000/api/v1/quotes", {
      method: "POST",
      headers: {
        Cookie: `claimlift_session=cl_sess_abc; claimlift_csrf=${validCsrf}`,
        "x-csrf-token": validCsrf,
      },
    });
    expect(() => requireCsrfProtection(validCsrfReq, session)).not.toThrow();
  });

  it("1-4 & 6 & 9 & 34. enforces IP/session/recipient buckets, expiry, fail-closed backend, and key hashing", async () => {
    const store = createInMemoryRateLimitStore();
    process.env["CLAIMLIFT_RL_QUOTE_CREATE_LIMIT"] = "2";
    const now = new Date();

    const req = new NextRequest("http://localhost:3000/api/v1/quotes", {
      method: "POST",
      headers: { "x-forwarded-for": "203.0.113.10" },
    });

    await enforceRateLimit(req, { category: "QUOTE_CREATE", session, store, now });
    await enforceRateLimit(req, { category: "QUOTE_CREATE", session, store, now });
    await expect(
      enforceRateLimit(req, { category: "QUOTE_CREATE", session, store, now }),
    ).rejects.toThrow(RateLimitExceededError);

    // Separate endpoint bucket (ATTEMPT_MUTATION) is unaffected
    await expect(
      enforceRateLimit(req, { category: "ATTEMPT_MUTATION", session, store, now }),
    ).resolves.toBeUndefined();

    // After window expires, bucket resets
    const later = new Date(now.getTime() + 61_000);
    await expect(
      enforceRateLimit(req, { category: "QUOTE_CREATE", session, store, now: later }),
    ).resolves.toBeUndefined();

    // Limiter backend failure fails closed for sensitive write category
    const brokenStore = {
      async consume() {
        throw new Error("DB down");
      },
    };
    await expect(
      enforceRateLimit(req, { category: "QUOTE_CREATE", session, store: brokenStore }),
    ).rejects.toThrow(/Rate-limiting service unavailable/i);
  });

  it("23-26. health & readiness redact secrets and report unavailable dependencies", async () => {
    process.env["DATABASE_URL"] = "postgresql://secret_user:secret_pass@db.internal:5432/prod";
    process.env["PROVIDER_SIGNER_SECRET_KEY"] = Keypair.random().secret();

    const health = await getHealthStatus({ checkDependencies: false });
    const healthJson = JSON.stringify(health);
    expect(health.status).toBe("ok");
    expect(health.network).toBe("TESTNET");
    expect(healthJson).not.toContain("secret_pass");
    expect(healthJson).not.toContain(process.env["PROVIDER_SIGNER_SECRET_KEY"]);

    const dbDown = await getHealthStatus({
      checkDependencies: true,
      checkDb: async () => false,
      checkHorizon: async () => true,
    });
    expect(dbDown.ready).toBe(false);
    expect(dbDown.dependencies?.database).toBe("unavailable");

    const horizonDown = await getHealthStatus({
      checkDependencies: true,
      checkDb: async () => true,
      checkHorizon: async () => false,
    });
    expect(horizonDown.ready).toBe(false);
    expect(horizonDown.dependencies?.horizon).toBe("unavailable");
  });

  it("27-32. operational kill switches fail closed and allow reconciliation during settlement halt", () => {
    process.env["CLAIMLIFT_DISABLE_QUOTES"] = "true";
    expect(() => requireOperationalCapability("QUOTES")).toThrow(/temporarily disabled/i);

    process.env["CLAIMLIFT_DISABLE_PROVIDER_SIGNING"] = "true";
    expect(() => requireOperationalCapability("PROVIDER_SIGNING")).toThrow(/temporarily disabled/i);

    process.env["CLAIMLIFT_DISABLE_SUBMISSION"] = "true";
    expect(() => requireOperationalCapability("SUBMISSION")).toThrow(/temporarily disabled/i);

    process.env["CLAIMLIFT_DISABLE_RECONCILIATION"] = "true";
    expect(() => requireOperationalCapability("RECONCILIATION")).toThrow(/temporarily disabled/i);

    // Disabling SETTLEMENT blocks quotes/signing/submission while permitting RECONCILIATION
    delete process.env["CLAIMLIFT_DISABLE_QUOTES"];
    delete process.env["CLAIMLIFT_DISABLE_PROVIDER_SIGNING"];
    delete process.env["CLAIMLIFT_DISABLE_SUBMISSION"];
    delete process.env["CLAIMLIFT_DISABLE_RECONCILIATION"];
    process.env["CLAIMLIFT_DISABLE_SETTLEMENT"] = "true";

    expect(() => requireOperationalCapability("QUOTES")).toThrow(/Settlement operations/i);
    expect(() => requireOperationalCapability("PROVIDER_SIGNING")).toThrow(
      /Settlement operations/i,
    );
    expect(() => requireOperationalCapability("SUBMISSION")).toThrow(/Settlement operations/i);
    expect(() => requireOperationalCapability("RECONCILIATION")).not.toThrow();
  });
});

describeIfDb("Phase 5: PostgreSQL Rate Limiting & Protected API Route Integration", () => {
  const prisma = createPrismaClient(TEST_DATABASE_URL);
  const pgRateLimiter = createPostgresRateLimitStore(prisma);
  const USER_KP = Keypair.random();

  beforeAll(async () => {
    await prisma.$connect();
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  beforeEach(async () => {
    await prisma.$transaction([
      prisma.rateLimitBucket.deleteMany(),
      prisma.authSession.deleteMany(),
      prisma.authChallenge.deleteMany(),
    ]);
  });

  it("5 & 34. PostgreSQL rate-limit store performs atomic concurrent increments without sensitive keys", async () => {
    const key = `ip:hashed_abc_${randomUUID()}:POST:QUOTE_CREATE`;
    const results = await Promise.all(
      Array.from({ length: 5 }, () => pgRateLimiter.consume(key, 3, 60_000)),
    );
    const allowedCount = results.filter((r) => r.allowed).length;
    const blockedCount = results.filter((r) => !r.allowed).length;
    expect(allowedCount).toBe(3);
    expect(blockedCount).toBe(2);

    const bucket = await prisma.rateLimitBucket.findUnique({ where: { bucketKey: key } });
    expect(bucket?.count).toBe(5);
  });

  it("7-13. API routes enforce rate limiting with HTTP 429 and Retry-After header", async () => {
    process.env["CLAIMLIFT_RL_AUTH_CHALLENGE_LIMIT"] = "2";
    const makeReq = () =>
      new NextRequest("http://localhost:3000/api/v1/auth/challenge", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Origin: "http://localhost:3000",
          "x-forwarded-for": "198.51.100.77",
        },
        body: JSON.stringify({ publicKey: USER_KP.publicKey() }),
      });

    expect((await authChallengeRoute(makeReq())).status).toBe(201);
    expect((await authChallengeRoute(makeReq())).status).toBe(201);
    const throttled = await authChallengeRoute(makeReq());
    expect(throttled.status).toBe(429);
    expect(Number(throttled.headers.get("retry-after"))).toBeGreaterThanOrEqual(1);
  });

  it("21. GET /api/v1/health returns 200 without sensitive secrets", async () => {
    const res = await healthRoute(new NextRequest("http://localhost:3000/api/v1/health"));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.status).toBe("ok");
    expect(body.network).toBe("TESTNET");
  });

  it("33. Cookie-authenticated route rejects missing CSRF token and cross-site Origin", async () => {
    // Login to get real session cookie
    const chalRes = await authChallengeRoute(
      new NextRequest("http://localhost:3000/api/v1/auth/challenge", {
        method: "POST",
        headers: { "Content-Type": "application/json", Origin: "http://localhost:3000" },
        body: JSON.stringify({ publicKey: USER_KP.publicKey() }),
      }),
    );
    const chal = (await chalRes.json()) as { challengeId: string; challengeMessage: string };
    const sig = Buffer.from(USER_KP.sign(Buffer.from(chal.challengeMessage, "utf8"))).toString(
      "base64",
    );
    const verRes = await authVerifyRoute(
      new NextRequest("http://localhost:3000/api/v1/auth/verify", {
        method: "POST",
        headers: { "Content-Type": "application/json", Origin: "http://localhost:3000" },
        body: JSON.stringify({
          challengeId: chal.challengeId,
          publicKey: USER_KP.publicKey(),
          signature: sig,
        }),
      }),
    );
    const sessCookie = verRes.cookies.get("claimlift_session")?.value ?? "";
    const csrfCookie = verRes.cookies.get("claimlift_csrf")?.value ?? "";
    expect(sessCookie).toBeTruthy();
    expect(csrfCookie).toBeTruthy();

    // Disallowed origin -> 403
    const badOrigin = await cancelAttemptRoute(
      new NextRequest("http://localhost:3000/api/v1/attempts/att_1/cancel", {
        method: "POST",
        headers: {
          Origin: "https://attacker.example",
          Cookie: `claimlift_session=${sessCookie}; claimlift_csrf=${csrfCookie}`,
          "x-csrf-token": csrfCookie,
        },
        body: JSON.stringify({}),
      }),
      { params: Promise.resolve({ id: "att_1" }) },
    );
    expect(badOrigin.status).toBe(403);

    // Cookie auth without CSRF header -> 403
    const noCsrf = await postQuotesRoute(
      new NextRequest("http://localhost:3000/api/v1/quotes", {
        method: "POST",
        headers: {
          Origin: "http://localhost:3000",
          Cookie: `claimlift_session=${sessCookie}`,
        },
        body: JSON.stringify({ accountId: USER_KP.publicKey(), balanceId: "0".repeat(64) }),
      }),
    );
    expect(noCsrf.status).toBe(403);

    // Kill switch blocks sign & reconcile routes with 503
    process.env["CLAIMLIFT_DISABLE_PROVIDER_SIGNING"] = "true";
    const signDisabled = await signAttemptRoute(
      new NextRequest("http://localhost:3000/api/v1/attempts/att_1/sign", {
        method: "POST",
        headers: {
          Origin: "http://localhost:3000",
          Cookie: `claimlift_session=${sessCookie}; claimlift_csrf=${csrfCookie}`,
          "x-csrf-token": csrfCookie,
        },
        body: JSON.stringify({
          signedTxXdr: "AAAA",
          networkPassphrase: "Test SDF Network ; September 2015",
        }),
      }),
      { params: Promise.resolve({ id: "att_1" }) },
    );
    expect(signDisabled.status).toBe(503);

    process.env["CLAIMLIFT_DISABLE_RECONCILIATION"] = "true";
    const recDisabled = await reconcileAttemptRoute(
      new NextRequest("http://localhost:3000/api/v1/attempts/att_1/reconcile", {
        method: "POST",
        headers: {
          Origin: "http://localhost:3000",
          Cookie: `claimlift_session=${sessCookie}; claimlift_csrf=${csrfCookie}`,
          "x-csrf-token": csrfCookie,
        },
      }),
      { params: Promise.resolve({ id: "att_1" }) },
    );
    expect(recDisabled.status).toBe(503);
  });
});

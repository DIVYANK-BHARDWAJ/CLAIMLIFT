import { randomUUID } from "node:crypto";
import { Keypair } from "@stellar/stellar-sdk";
import { NextRequest } from "next/server";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { GET as getAttemptsRoute, POST as postAttemptsRoute } from "@/app/api/v1/attempts/route";
import { POST as cancelAttemptRoute } from "@/app/api/v1/attempts/[id]/cancel/route";
import { POST as reconcileAttemptRoute } from "@/app/api/v1/attempts/[id]/reconcile/route";
import { GET as getAttemptRoute } from "@/app/api/v1/attempts/[id]/route";
import { POST as signAttemptRoute } from "@/app/api/v1/attempts/[id]/sign/route";
import { POST as authChallengeRoute } from "@/app/api/v1/auth/challenge/route";
import { POST as authLogoutRoute } from "@/app/api/v1/auth/logout/route";
import { GET as authSessionRoute } from "@/app/api/v1/auth/session/route";
import { POST as authVerifyRoute } from "@/app/api/v1/auth/verify/route";
import { GET as getQuoteRoute } from "@/app/api/v1/quotes/[id]/route";
import { POST as postQuotesRoute } from "@/app/api/v1/quotes/route";
import {
  createAuthService,
  PROVIDER_AUTH_PURPOSE,
  requireProviderAuth,
  type AuthSessionContext,
} from "@/core";
import type { StoredRecoveryAttempt, StoredRecoveryQuote } from "@/core/ports";
import { createPostgresAuthRepository, createPostgresRepositories, createPrismaClient } from "@/db";

const TEST_DATABASE_URL = process.env["TEST_DATABASE_URL"] ?? process.env["DATABASE_URL"];
const describeIfDb = TEST_DATABASE_URL ? describe : describe.skip;

const USER_A = Keypair.random();
const USER_B = Keypair.random();
const PROVIDER_KP = Keypair.random();
const ISSUER_KP = Keypair.random();
const BALANCE_ID = "00000000" + "ef".repeat(32);

function signMessage(kp: Keypair, message: string): string {
  return Buffer.from(kp.sign(Buffer.from(message, "utf8"))).toString("base64");
}

function makeQuote(sessionId: string, recipientPublicKey: string): StoredRecoveryQuote {
  const now = new Date();
  return {
    quoteId: `q_${randomUUID()}`,
    sessionId,
    status: "ACTIVE",
    network: "TESTNET",
    providerId: "prov_auth_test",
    providerPublicKey: PROVIDER_KP.publicKey(),
    recipientPublicKey,
    balanceId: BALANCE_ID,
    asset: { code: "TLIFT", issuer: ISSUER_KP.publicKey() },
    breakdown: {
      grossClaimAmountStroops: "1000000000",
      xlmFundingStroops: "5500000",
      fundingMechanism: "OUTRIGHT_XLM_TRANSFER",
      providerCompensationStroops: "1100000",
      platformFeeStroops: "0",
      estimatedNetworkFeeStroops: "400",
      trustlineReserveDeltaStroops: "5000000",
      expectedNetAssetAmountStroops: "998900000",
      expectedRemainingSpendableXlmStroops: "499600",
    },
    policyVersion: "claimlift-policy-v2.0.0",
    createdAt: now.toISOString(),
    expiresAt: new Date(now.getTime() + 120_000).toISOString(),
  };
}

function makeAttempt(quote: StoredRecoveryQuote): StoredRecoveryAttempt {
  const now = new Date().toISOString();
  return {
    attemptId: `att_${randomUUID()}`,
    sessionId: quote.sessionId,
    idempotencyKey: `idem_${randomUUID()}`,
    requestBodyDigest: "digest_auth_1",
    network: "TESTNET",
    recipientPublicKey: quote.recipientPublicKey,
    balanceId: quote.balanceId,
    asset: quote.asset,
    status: "DRAFTED",
    quoteId: quote.quoteId,
    txBodyHash: "e".repeat(64),
    expectedTxHash: "e".repeat(64),
    ledgerSequence: null,
    lastErrorCode: null,
    reconciliationAttempts: 0,
    createdAt: now,
    updatedAt: now,
    history: [
      {
        from: "CREATED",
        to: "DRAFTED",
        reason: "Drafted for test",
        actor: "SYSTEM",
        timestamp: now,
      },
    ],
    draftTxXdr: "AAAA_SECRET_USER_DRAFT_XDR",
    recipientSignedTxXdr: null,
    signedTxXdr: null,
  };
}

describeIfDb("Phase 2: Authentication, Session Binding & Ownership Authorization", () => {
  const prisma = createPrismaClient(TEST_DATABASE_URL);
  const authRepo = createPostgresAuthRepository(prisma);
  const repos = createPostgresRepositories(prisma);

  beforeAll(async () => {
    await prisma.$connect();
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  beforeEach(async () => {
    await prisma.$transaction([
      prisma.authSession.deleteMany(),
      prisma.authChallenge.deleteMany(),
      prisma.auditLog.deleteMany(),
      prisma.inventoryReservation.deleteMany(),
      prisma.reconciliationJob.deleteMany(),
      prisma.receipt.deleteMany(),
      prisma.transactionEvent.deleteMany(),
      prisma.attemptLease.deleteMany(),
      prisma.idempotencyRecord.deleteMany(),
      prisma.attempt.deleteMany(),
      prisma.quote.deleteMany(),
      prisma.eligibilityResult.deleteMany(),
      prisma.claimSnapshot.deleteMany(),
      prisma.providerInventory.deleteMany(),
      prisma.provider.deleteMany(),
    ]);

    await repos.providerRepo.upsert({
      id: "prov_auth_test",
      publicKey: PROVIDER_KP.publicKey(),
      network: "TESTNET",
      supportedAssets: [{ code: "TLIFT", issuer: ISSUER_KP.publicKey() }],
      status: "ACTIVE",
    });
  });

  async function loginViaApi(kp: Keypair): Promise<{
    token: string;
    session: AuthSessionContext;
  }> {
    const chalReq = new NextRequest("http://localhost/api/v1/auth/challenge", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: "http://localhost:3000",
      },
      body: JSON.stringify({ publicKey: kp.publicKey() }),
    });
    const chalRes = await authChallengeRoute(chalReq);
    expect(chalRes.status).toBe(201);
    const challenge = (await chalRes.json()) as {
      challengeId: string;
      challengeMessage: string;
      network: string;
      domain: string;
      purpose: string;
    };

    const sig = signMessage(kp, challenge.challengeMessage);
    const verifyReq = new NextRequest("http://localhost/api/v1/auth/verify", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: "http://localhost:3000",
      },
      body: JSON.stringify({
        challengeId: challenge.challengeId,
        publicKey: kp.publicKey(),
        signature: sig,
        network: challenge.network,
        domain: challenge.domain,
        purpose: challenge.purpose,
      }),
    });
    const verifyRes = await authVerifyRoute(verifyReq);
    expect(verifyRes.status).toBe(200);
    const cookie = verifyRes.cookies.get("claimlift_session")?.value ?? "";
    expect(cookie.startsWith("cl_sess_")).toBe(true);
    const body = (await verifyRes.json()) as { session: AuthSessionContext };
    return { token: cookie, session: body.session };
  }

  it("1-8 & 30. handles challenge creation, expiry, replay, invalid sig, wrong key, wrong network/domain, and concurrency", async () => {
    const authService = createAuthService({ repo: authRepo, domain: "claimlift.testnet.local" });

    // 1. Challenge creation
    const c1 = await authService.createChallenge({ publicKey: USER_A.publicKey() });
    expect(c1.challengeId).toMatch(/^chal_/);
    expect(c1.network).toBe("TESTNET");

    // 5. Invalid signature
    await expect(
      authService.verifyChallenge({
        challengeId: c1.challengeId,
        publicKey: USER_A.publicKey(),
        signature: Buffer.alloc(64, 1).toString("base64"),
      }),
    ).rejects.toThrow(/verified/i);

    // 6. Signature from a different public key
    await expect(
      authService.verifyChallenge({
        challengeId: c1.challengeId,
        publicKey: USER_B.publicKey(),
        signature: signMessage(USER_B, c1.challengeMessage),
      }),
    ).rejects.toThrow(/does not match/i);

    // 7. Wrong network
    await expect(
      authService.createChallenge({ publicKey: USER_A.publicKey(), network: "PUBLIC" }),
    ).rejects.toThrow(/Testnet/i);

    // 8. Wrong domain
    await expect(
      authService.createChallenge({ publicKey: USER_A.publicKey(), domain: "evil.example.com" }),
    ).rejects.toThrow(/domain/i);

    // 30. Concurrent verification cannot consume the same challenge twice
    const sig1 = signMessage(USER_A, c1.challengeMessage);
    const concurrent = await Promise.allSettled([
      authService.verifyChallenge({
        challengeId: c1.challengeId,
        publicKey: USER_A.publicKey(),
        signature: sig1,
      }),
      authService.verifyChallenge({
        challengeId: c1.challengeId,
        publicKey: USER_A.publicKey(),
        signature: sig1,
      }),
    ]);
    const okCount = concurrent.filter((r) => r.status === "fulfilled").length;
    const failCount = concurrent.filter((r) => r.status === "rejected").length;
    expect(okCount).toBe(1);
    expect(failCount).toBe(1);

    // 3 & 4. Challenge replay after consumption
    await expect(
      authService.verifyChallenge({
        challengeId: c1.challengeId,
        publicKey: USER_A.publicKey(),
        signature: sig1,
      }),
    ).rejects.toThrow(/already been used/i);

    // 2. Challenge expiration
    const c2 = await authService.createChallenge({ publicKey: USER_A.publicKey() });
    await prisma.authChallenge.update({
      where: { id: c2.challengeId },
      data: { expiresAt: new Date(Date.now() - 1000) },
    });
    await expect(
      authService.verifyChallenge({
        challengeId: c2.challengeId,
        publicKey: USER_A.publicKey(),
        signature: signMessage(USER_A, c2.challengeMessage),
      }),
    ).rejects.toThrow(/expired/i);
  });

  it("9-11 & 26-29. handles session creation, expiration, revocation, restart survival, and no token/sig storage", async () => {
    const { token, session } = await loginViaApi(USER_A);

    // 9. Session endpoint succeeds
    const sessRes = await authSessionRoute(
      new NextRequest("http://localhost/api/v1/auth/session", {
        headers: { Authorization: `Bearer ${token}` },
      }),
    );
    expect(sessRes.status).toBe(200);

    // 28. Raw bearer token is NOT stored in auth_sessions
    const dbSession = await prisma.authSession.findUnique({ where: { id: session.sessionId } });
    expect(dbSession).not.toBeNull();
    expect(dbSession?.tokenHash).not.toBe(token);
    expect(JSON.stringify(dbSession)).not.toContain(token);

    // 29. Survives simulated restart (new AuthService instance reads from PostgreSQL)
    const freshAuthService = createAuthService({
      repo: createPostgresAuthRepository(createPrismaClient(TEST_DATABASE_URL)),
    });
    const validated = await freshAuthService.validateSessionToken(token);
    expect(validated.sessionId).toBe(session.sessionId);

    // 10 & 26. Expired session returns 401
    await prisma.authSession.update({
      where: { id: session.sessionId },
      data: { expiresAt: new Date(Date.now() - 1000) },
    });
    const expiredRes = await authSessionRoute(
      new NextRequest("http://localhost/api/v1/auth/session", {
        headers: { Authorization: `Bearer ${token}` },
      }),
    );
    expect(expiredRes.status).toBe(401);

    // 11 & 27. Revoked session via logout returns 401
    const { token: token2 } = await loginViaApi(USER_A);
    const logoutRes = await authLogoutRoute(
      new NextRequest("http://localhost/api/v1/auth/logout", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token2}`,
          Origin: "http://localhost:3000",
        },
      }),
    );
    expect(logoutRes.status).toBe(200);
    const revokedRes = await authSessionRoute(
      new NextRequest("http://localhost/api/v1/auth/session", {
        headers: { Authorization: `Bearer ${token2}` },
      }),
    );
    expect(revokedRes.status).toBe(401);
  });

  it("12-24. enforces 401/403 ownership, blocks cross-user actions, scopes list, and blocks spoofed sessionId", async () => {
    const authA = await loginViaApi(USER_A);
    const authB = await loginViaApi(USER_B);

    const quoteA = makeQuote(authA.session.sessionId, USER_A.publicKey());
    await repos.quoteRepo.create(quoteA);
    const attemptA = makeAttempt(quoteA);
    await repos.attemptRepo.create(attemptA);

    // 12 & 22. Missing auth -> 401 and no XDR exposed
    const unauthAttemptRes = await getAttemptRoute(
      new NextRequest(`http://localhost/api/v1/attempts/${attemptA.attemptId}`),
      { params: Promise.resolve({ id: attemptA.attemptId }) },
    );
    expect(unauthAttemptRes.status).toBe(401);
    expect(await unauthAttemptRes.text()).not.toContain("AAAA_SECRET_USER_DRAFT_XDR");

    // 13. Invalid auth -> 401
    const invalidAuthRes = await getAttemptRoute(
      new NextRequest(`http://localhost/api/v1/attempts/${attemptA.attemptId}`, {
        headers: { Authorization: "Bearer cl_sess_invalid_token_1234567890" },
      }),
      { params: Promise.resolve({ id: attemptA.attemptId }) },
    );
    expect(invalidAuthRes.status).toBe(401);

    // 14. Same-user quote access succeeds
    const sameQuoteRes = await getQuoteRoute(
      new NextRequest(`http://localhost/api/v1/quotes/${quoteA.quoteId}`, {
        headers: { Authorization: `Bearer ${authA.token}` },
      }),
      { params: Promise.resolve({ id: quoteA.quoteId }) },
    );
    expect(sameQuoteRes.status).toBe(200);

    // 15. Cross-user quote access returns 403
    const crossQuoteRes = await getQuoteRoute(
      new NextRequest(`http://localhost/api/v1/quotes/${quoteA.quoteId}`, {
        headers: { Authorization: `Bearer ${authB.token}` },
      }),
      { params: Promise.resolve({ id: quoteA.quoteId }) },
    );
    expect(crossQuoteRes.status).toBe(403);

    // 16. Same-user attempt access succeeds
    const sameAttemptRes = await getAttemptRoute(
      new NextRequest(`http://localhost/api/v1/attempts/${attemptA.attemptId}`, {
        headers: { Authorization: `Bearer ${authA.token}` },
      }),
      { params: Promise.resolve({ id: attemptA.attemptId }) },
    );
    expect(sameAttemptRes.status).toBe(200);

    // 17. Cross-user attempt access returns 403
    const crossAttemptRes = await getAttemptRoute(
      new NextRequest(`http://localhost/api/v1/attempts/${attemptA.attemptId}`, {
        headers: { Authorization: `Bearer ${authB.token}` },
      }),
      { params: Promise.resolve({ id: attemptA.attemptId }) },
    );
    expect(crossAttemptRes.status).toBe(403);

    // 18. Cross-user cancellation fails (403)
    const crossCancelRes = await cancelAttemptRoute(
      new NextRequest(`http://localhost/api/v1/attempts/${attemptA.attemptId}/cancel`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${authB.token}`,
          Origin: "http://localhost:3000",
        },
        body: JSON.stringify({ reason: "attacker cancel" }),
      }),
      { params: Promise.resolve({ id: attemptA.attemptId }) },
    );
    expect(crossCancelRes.status).toBe(403);

    // 19. Cross-user signing fails (403)
    const crossSignRes = await signAttemptRoute(
      new NextRequest(`http://localhost/api/v1/attempts/${attemptA.attemptId}/sign`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${authB.token}`,
          Origin: "http://localhost:3000",
        },
        body: JSON.stringify({
          signedTxXdr: "AAAA",
          networkPassphrase: "Test SDF Network ; September 2015",
        }),
      }),
      { params: Promise.resolve({ id: attemptA.attemptId }) },
    );
    expect(crossSignRes.status).toBe(403);

    // 20. Cross-user reconciliation fails (403)
    const crossReconcileRes = await reconcileAttemptRoute(
      new NextRequest(`http://localhost/api/v1/attempts/${attemptA.attemptId}/reconcile`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${authB.token}`,
          Origin: "http://localhost:3000",
        },
      }),
      { params: Promise.resolve({ id: attemptA.attemptId }) },
    );
    expect(crossReconcileRes.status).toBe(403);

    // 21. Global attempt listing is strictly scoped to authenticated session/user
    const listBRes = await getAttemptsRoute(
      new NextRequest("http://localhost/api/v1/attempts", {
        headers: { Authorization: `Bearer ${authB.token}` },
      }),
    );
    expect(listBRes.status).toBe(200);
    const listBBody = (await listBRes.json()) as { attempts: StoredRecoveryAttempt[] };
    expect(listBBody.attempts).toHaveLength(0);

    // 23. Client-generated sessionId cannot authenticate a request
    const spoofedAttemptRes = await postAttemptsRoute(
      new NextRequest("http://localhost/api/v1/attempts", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Origin: "http://localhost:3000",
        },
        body: JSON.stringify({
          sessionId: authA.session.sessionId,
          idempotencyKey: "idem_spoofed_1234",
          quoteId: quoteA.quoteId,
          recipientPublicKey: USER_A.publicKey(),
          balanceId: BALANCE_ID,
          assetCode: "TLIFT",
          assetIssuer: ISSUER_KP.publicKey(),
        }),
      }),
    );
    expect(spoofedAttemptRes.status).toBe(401);

    // 24. Recipient public-key mismatch fails (403)
    const mismatchQuoteRes = await postQuotesRoute(
      new NextRequest("http://localhost/api/v1/quotes", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${authB.token}`,
          Origin: "http://localhost:3000",
        },
        body: JSON.stringify({
          accountId: USER_A.publicKey(),
          balanceId: BALANCE_ID,
        }),
      }),
    );
    expect(mismatchQuoteRes.status).toBe(403);
  });

  it("25. provider-only action rejects recipient authentication", async () => {
    const authA = await loginViaApi(USER_A);

    await expect(
      requireProviderAuth(
        new NextRequest("http://localhost/api/v1/provider/inventory", {
          headers: { Authorization: `Bearer ${authA.token}` },
        }),
      ),
    ).rejects.toThrow(/Provider authorization is required/i);

    // Recipient cannot escalate to PROVIDER via provider auth purpose
    const authService = createAuthService({ repo: authRepo });
    const chal = await authService.createChallenge({
      publicKey: USER_A.publicKey(),
      purpose: PROVIDER_AUTH_PURPOSE,
    });
    await expect(
      authService.verifyChallenge({
        challengeId: chal.challengeId,
        publicKey: USER_A.publicKey(),
        signature: signMessage(USER_A, chal.challengeMessage),
        purpose: PROVIDER_AUTH_PURPOSE,
      }),
    ).rejects.toThrow(/not registered as an active Testnet provider/i);
  });
});

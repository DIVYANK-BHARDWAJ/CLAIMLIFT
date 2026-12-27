import { Keypair, TransactionBuilder } from "@stellar/stellar-sdk";
import { NextRequest } from "next/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { parseStrictJsonObject } from "@/app/api/v1/error-response";
import { GET as getReceiptByHashRoute } from "@/app/api/v1/receipts/[hash]/route";
import { getCsrfSecret, getHorizonReadinessTimeoutMs } from "@/config/env";
import { createRecoveryOrchestrator, extractClientIp, extractSessionToken } from "@/core";
import { createInMemoryDevStores } from "@/core/dev-adapters/in-memory-stores";
import type { StoredRecoveryAttempt, StoredRecoveryQuote } from "@/core/ports";
import { buildCanonicalRecoveryTransaction, TESTNET_PASSPHRASE } from "@/stellar";
import nextConfig from "../next.config";

describe("API & runtime security hardening regression tests", () => {
  const originalNodeEnv = process.env["NODE_ENV"];
  const originalCsrfSecret = process.env["CLAIMLIFT_CSRF_SECRET"];
  const originalTrustedHops = process.env["CLAIMLIFT_TRUSTED_PROXY_HOPS"];
  const originalReadinessTimeout = process.env["CLAIMLIFT_HORIZON_READINESS_TIMEOUT_MS"];

  afterEach(() => {
    (process.env as Record<string, string | undefined>)["NODE_ENV"] = originalNodeEnv;
    if (originalCsrfSecret === undefined) {
      delete process.env["CLAIMLIFT_CSRF_SECRET"];
    } else {
      process.env["CLAIMLIFT_CSRF_SECRET"] = originalCsrfSecret;
    }
    if (originalTrustedHops === undefined) {
      delete process.env["CLAIMLIFT_TRUSTED_PROXY_HOPS"];
    } else {
      process.env["CLAIMLIFT_TRUSTED_PROXY_HOPS"] = originalTrustedHops;
    }
    if (originalReadinessTimeout === undefined) {
      delete process.env["CLAIMLIFT_HORIZON_READINESS_TIMEOUT_MS"];
    } else {
      process.env["CLAIMLIFT_HORIZON_READINESS_TIMEOUT_MS"] = originalReadinessTimeout;
    }
  });

  it("fails closed when CLAIMLIFT_CSRF_SECRET is missing or short in production", () => {
    (process.env as Record<string, string | undefined>)["NODE_ENV"] = "production";
    delete process.env["CLAIMLIFT_CSRF_SECRET"];
    expect(() => getCsrfSecret()).toThrow(/CLAIMLIFT_CSRF_SECRET must be set/i);

    process.env["CLAIMLIFT_CSRF_SECRET"] = "too-short-secret-123456";
    expect(() => getCsrfSecret()).toThrow(/at least 32 characters/i);

    const strongSecret = "a".repeat(32);
    process.env["CLAIMLIFT_CSRF_SECRET"] = strongSecret;
    expect(getCsrfSecret()).toBe(strongSecret);
  });

  it("rejects oversized JSON request bodies with HTTP 413", async () => {
    const reqByHeader = new Request("http://localhost:3000/api/v1/verify", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "content-length": String(100 * 1024),
      },
      body: JSON.stringify({ txHash: "a".repeat(64) }),
    });
    const res1 = await parseStrictJsonObject(reqByHeader, ["txHash"]);
    expect(res1).toBeInstanceOf(Response);
    if (res1 instanceof Response) {
      expect(res1.status).toBe(413);
    }

    const oversizedPayload = JSON.stringify({ txHash: "a".repeat(70 * 1024) });
    const reqByBytes = new Request("http://localhost:3000/api/v1/verify", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: oversizedPayload,
    });
    const res2 = await parseStrictJsonObject(reqByBytes, ["txHash"]);
    expect(res2).toBeInstanceOf(Response);
    if (res2 instanceof Response) {
      expect(res2.status).toBe(413);
    }
  });

  it("rejects prototype-pollution keys (__proto__, constructor, prototype)", async () => {
    for (const payload of [
      '{"__proto__":{"polluted":true}}',
      '{"constructor":{"prototype":{"polluted":true}}}',
      '{"prototype":{"polluted":true}}',
    ]) {
      const req = new Request("http://localhost:3000/api/v1/verify", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: payload,
      });
      const res = await parseStrictJsonObject(req, ["txHash"]);
      expect(res).toBeInstanceOf(Response);
      if (res instanceof Response) {
        expect(res.status).toBe(400);
        const json = (await res.json()) as { error?: { code?: string } };
        expect(json.error?.code).toBe("UNKNOWN_FIELD");
      }
    }
  });

  it("handles malformed percent-encoded session cookies safely without throwing URIError", () => {
    const req = new Request("http://localhost:3000/api/v1/attempts", {
      headers: { cookie: "claimlift_session=%E0%A4%A" },
    });
    expect(extractSessionToken(req)).toBeNull();
  });

  it("rejects malformed transaction hash on GET /api/v1/receipts/[hash] with HTTP 400", async () => {
    const req = new NextRequest("http://localhost:3000/api/v1/receipts/not-a-valid-hash");
    const res = await getReceiptByHashRoute(req, {
      params: Promise.resolve({ hash: "not-a-valid-hash" }),
    });
    expect(res.status).toBe(400);
    const json = (await res.json()) as { error?: { code?: string } };
    expect(json.error?.code).toBe("INVALID_REQUEST");
  });

  it("configures mandatory HTTP security headers on all routes", async () => {
    expect(typeof nextConfig.headers).toBe("function");
    const rules = (await nextConfig.headers?.()) ?? [];
    const globalRule = rules.find((r) => r.source === "/:path*");
    expect(globalRule).toBeDefined();
    const map = new Map((globalRule?.headers ?? []).map((h) => [h.key, h.value]));
    expect(map.get("X-Content-Type-Options")).toBe("nosniff");
    expect(map.get("X-Frame-Options")).toBe("DENY");
    expect(map.get("Referrer-Policy")).toBe("strict-origin-when-cross-origin");
    expect(map.get("Permissions-Policy")).toBeTruthy();
    expect(map.get("Cross-Origin-Opener-Policy")).toBe("same-origin-allow-popups");
  });

  it("ignores spoofed X-Forwarded-For by default and parses from the right when trusted", () => {
    delete process.env["CLAIMLIFT_TRUSTED_PROXY_HOPS"];
    const spoofed = new Request("http://localhost:3000/api/v1/health", {
      headers: {
        "x-forwarded-for": "1.2.3.4, 203.0.113.42",
        "x-real-ip": "5.6.7.8",
      },
    });
    expect(extractClientIp(spoofed)).toBe("127.0.0.1");

    // 1 trusted proxy: rightmost valid IP wins, attacker-prepended leftmost IP ignored
    expect(extractClientIp(spoofed, { trustedProxyHops: 1 })).toBe("203.0.113.42");

    // 2 trusted proxies: second from right wins
    const multiProxy = new Request("http://localhost:3000/api/v1/health", {
      headers: { "x-forwarded-for": "9.9.9.9, 198.51.100.7, 10.0.0.1" },
    });
    expect(extractClientIp(multiProxy, { trustedProxyHops: 2 })).toBe("198.51.100.7");

    // Malformed header entries ignored safely
    const malformed = new Request("http://localhost:3000/api/v1/health", {
      headers: { "x-forwarded-for": "not-an-ip, <script>" },
    });
    expect(extractClientIp(malformed, { trustedProxyHops: 1 })).toBe("127.0.0.1");
  });

  it("uses bounded configurable Horizon readiness timeout (default 4000ms)", () => {
    delete process.env["CLAIMLIFT_HORIZON_READINESS_TIMEOUT_MS"];
    expect(getHorizonReadinessTimeoutMs()).toBe(4000);

    process.env["CLAIMLIFT_HORIZON_READINESS_TIMEOUT_MS"] = "6000";
    expect(getHorizonReadinessTimeoutMs()).toBe(6000);

    process.env["CLAIMLIFT_HORIZON_READINESS_TIMEOUT_MS"] = "50";
    expect(() => getHorizonReadinessTimeoutMs()).toThrow(/between 1000 and 15000/i);
  });

  it("blocks provider co-sign on unsigned DRAFTED attempts and concurrent lease races", async () => {
    const provider = Keypair.random();
    const recipient = Keypair.random();
    const issuer = Keypair.random();
    const balanceId = "00000000" + "33".repeat(32);
    const nowSec = Math.floor(Date.now() / 1000);
    const built = buildCanonicalRecoveryTransaction({
      networkPassphrase: TESTNET_PASSPHRASE,
      providerPublicKey: provider.publicKey(),
      providerSequence: "10",
      recipientPublicKey: recipient.publicKey(),
      balanceId,
      assetCode: "TLIFT",
      assetIssuer: issuer.publicKey(),
      xlmFundingStroops: "5500000",
      providerCompensationStroops: "1100000",
      minTimeUnix: nowSec - 10,
      maxTimeUnix: nowSec + 120,
    });

    const now = new Date();
    const quote: StoredRecoveryQuote = {
      quoteId: "q_race_1",
      sessionId: "sess_race_1",
      status: "ACCEPTED",
      network: "TESTNET",
      providerId: "prov_race_1",
      providerPublicKey: provider.publicKey(),
      recipientPublicKey: recipient.publicKey(),
      balanceId,
      asset: { code: "TLIFT", issuer: issuer.publicKey() },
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

    const { quoteRepo, attemptRepo, receiptRepo, idempotencyStore, leaseStore } =
      createInMemoryDevStores();
    await quoteRepo.create(quote);

    const drafted: StoredRecoveryAttempt = {
      attemptId: "att_race_unsigned",
      sessionId: quote.sessionId,
      idempotencyKey: "idem_race_unsigned",
      requestBodyDigest: "digest_race_unsigned",
      network: "TESTNET",
      recipientPublicKey: quote.recipientPublicKey,
      balanceId: quote.balanceId,
      asset: quote.asset,
      status: "DRAFTED",
      quoteId: quote.quoteId,
      txBodyHash: built.txHashHex,
      expectedTxHash: built.txHashHex,
      draftTxXdr: built.xdr,
      recipientSignedTxXdr: null,
      signedTxXdr: null,
      ledgerSequence: null,
      lastErrorCode: null,
      reconciliationAttempts: 0,
      createdAt: now.toISOString(),
      updatedAt: now.toISOString(),
      history: [],
    };
    await attemptRepo.save(drafted);

    const signSpy = vi.fn(async (xdr: string) => {
      await new Promise((r) => setTimeout(r, 25));
      const tx = TransactionBuilder.fromXDR(xdr, TESTNET_PASSPHRASE);
      tx.sign(provider);
      return tx.toXDR();
    });

    const orchestrator = createRecoveryOrchestrator({
      quotes: quoteRepo,
      attempts: attemptRepo,
      receipts: receiptRepo,
      idempotency: idempotencyStore,
      leases: leaseStore,
      providerCatalog: { getQuoteOfferForClaim: async () => null },
      providerSigner: {
        getPublicKey: async () => provider.publicKey(),
        signVerifiedTransaction: signSpy,
      },
      submitter: {
        submitTransaction: async () => ({
          outcome: "REJECTED",
          txHash: built.txHashHex,
          ledgerSequence: null,
          errorMessage: "unused",
        }),
        lookupTransactionByHash: async () => ({
          found: false,
          successful: false,
          txHash: built.txHashHex,
          ledgerSequence: null,
          envelopeXdr: null,
          feeChargedStroops: null,
        }),
      },
      horizonClient: {} as never,
    });

    // Unsigned attempt must fail closed without invoking provider signer
    await expect(orchestrator.applyProviderSignature(drafted.attemptId)).rejects.toThrow(
      /verified recipient signature/i,
    );
    expect(signSpy).not.toHaveBeenCalled();

    // Concurrent provider co-signing on RECIPIENT_SIGNED: exactly 1 succeeds, 1 lease conflict
    const recTx = TransactionBuilder.fromXDR(built.xdr, TESTNET_PASSPHRASE);
    recTx.sign(recipient);
    const recSignedXdr = recTx.toXDR();
    await attemptRepo.save({
      ...drafted,
      attemptId: "att_race_signed",
      status: "RECIPIENT_SIGNED",
      recipientSignedTxXdr: recSignedXdr,
    });

    const settled = await Promise.allSettled([
      orchestrator.applyProviderSignature("att_race_signed"),
      orchestrator.applyProviderSignature("att_race_signed"),
    ]);
    const fulfilled = settled.filter((r) => r.status === "fulfilled");
    const rejected = settled.filter((r) => r.status === "rejected");
    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    expect(signSpy).toHaveBeenCalledTimes(1);
  });
});

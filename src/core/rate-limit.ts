import { createHash } from "node:crypto";
import { isIP } from "node:net";
import type { NextRequest } from "next/server";
import { getTrustedProxyHops } from "@/config/env";
import { createPostgresRateLimitStore, getPrismaClient } from "@/db";
import type { AuthSessionContext } from "./auth";
import { CoreOrchestrationError } from "./errors";

export type RateLimitCategory =
  | "AUTH_CHALLENGE"
  | "AUTH_VERIFY"
  | "PUBLIC_INSPECT"
  | "QUOTE_CREATE"
  | "ATTEMPT_MUTATION"
  | "PROVIDER_SIGN"
  | "RECONCILIATION"
  | "RECEIPT_VERIFY"
  | "HEALTH";

export interface RateLimitPolicy {
  readonly limit: number;
  readonly windowMs: number;
  readonly failClosed: boolean;
}

/**
 * Default rate-limit policies per category (all overridable via env):
 * - Auth & signing: strict (10/min, fail-closed) to prevent brute-force & signer exhaustion.
 * - Quotes & mutations: moderate (15-20/min, fail-closed) to protect bounded provider inventory.
 * - Public inspection & receipts: higher (30/min) to support UI polling while protecting Horizon.
 */
export function getRateLimitPolicy(category: RateLimitCategory): RateLimitPolicy {
  const parseEnvInt = (name: string, def: number) => {
    const raw = process.env[name];
    if (!raw || raw.trim().length === 0) return def;
    const n = Number(raw.trim());
    return Number.isInteger(n) && n > 0 ? n : def;
  };

  switch (category) {
    case "AUTH_CHALLENGE":
      return {
        limit: parseEnvInt("CLAIMLIFT_RL_AUTH_CHALLENGE_LIMIT", 10),
        windowMs: 60_000,
        failClosed: true,
      };
    case "AUTH_VERIFY":
      return {
        limit: parseEnvInt("CLAIMLIFT_RL_AUTH_VERIFY_LIMIT", 10),
        windowMs: 60_000,
        failClosed: true,
      };
    case "PUBLIC_INSPECT":
      return {
        limit: parseEnvInt("CLAIMLIFT_RL_PUBLIC_INSPECT_LIMIT", 30),
        windowMs: 60_000,
        failClosed: false,
      };
    case "QUOTE_CREATE":
      return {
        limit: parseEnvInt("CLAIMLIFT_RL_QUOTE_CREATE_LIMIT", 15),
        windowMs: 60_000,
        failClosed: true,
      };
    case "ATTEMPT_MUTATION":
      return {
        limit: parseEnvInt("CLAIMLIFT_RL_ATTEMPT_MUTATION_LIMIT", 20),
        windowMs: 60_000,
        failClosed: true,
      };
    case "PROVIDER_SIGN":
      return {
        limit: parseEnvInt("CLAIMLIFT_RL_PROVIDER_SIGN_LIMIT", 10),
        windowMs: 60_000,
        failClosed: true,
      };
    case "RECONCILIATION":
      return {
        limit: parseEnvInt("CLAIMLIFT_RL_RECONCILIATION_LIMIT", 20),
        windowMs: 60_000,
        failClosed: true,
      };
    case "RECEIPT_VERIFY":
      return {
        limit: parseEnvInt("CLAIMLIFT_RL_RECEIPT_VERIFY_LIMIT", 30),
        windowMs: 60_000,
        failClosed: false,
      };
    case "HEALTH":
      return {
        limit: parseEnvInt("CLAIMLIFT_RL_HEALTH_LIMIT", 60),
        windowMs: 60_000,
        failClosed: false,
      };
  }
}

export interface RateLimitConsumeResult {
  readonly allowed: boolean;
  readonly count: number;
  readonly limit: number;
  readonly resetAt: Date;
  readonly retryAfterSeconds: number;
}

export interface RateLimitStore {
  consume(
    bucketKey: string,
    limit: number,
    windowMs: number,
    now?: Date,
  ): Promise<RateLimitConsumeResult>;
  consumeMany?(
    bucketKeys: readonly string[],
    limit: number,
    windowMs: number,
    now?: Date,
  ): Promise<readonly RateLimitConsumeResult[]>;
  purgeExpired?(now?: Date): Promise<number>;
}

/**
 * TEST ONLY — process-local in-memory rate-limit adapter for isolated unit tests.
 * Production runtime MUST use createPostgresRateLimitStore().
 */
export function createInMemoryRateLimitStore(): RateLimitStore {
  const buckets = new Map<string, { count: number; resetAtMs: number }>();

  return {
    async consume(bucketKey, limit, windowMs, now = new Date()): Promise<RateLimitConsumeResult> {
      const nowMs = now.getTime();
      const existing = buckets.get(bucketKey);
      if (!existing || existing.resetAtMs <= nowMs) {
        const resetAtMs = nowMs + windowMs;
        buckets.set(bucketKey, { count: 1, resetAtMs });
        return {
          allowed: 1 <= limit,
          count: 1,
          limit,
          resetAt: new Date(resetAtMs),
          retryAfterSeconds: Math.ceil(windowMs / 1000),
        };
      }
      existing.count += 1;
      const retryAfterSeconds = Math.max(1, Math.ceil((existing.resetAtMs - nowMs) / 1000));
      return {
        allowed: existing.count <= limit,
        count: existing.count,
        limit,
        resetAt: new Date(existing.resetAtMs),
        retryAfterSeconds,
      };
    },
  };
}

function hashIdentifier(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex").slice(0, 24);
}

export function extractClientIp(
  request: Request | NextRequest,
  options?: { readonly trustedProxyHops?: number | undefined },
): string {
  const trustedProxyHops = options?.trustedProxyHops ?? getTrustedProxyHops();

  // Only trust forwarding headers when the deployment explicitly declares proxy hops.
  if (trustedProxyHops > 0) {
    const forwarded = request.headers.get("x-forwarded-for");
    if (forwarded) {
      const validIps = forwarded
        .split(",")
        .map((part) => part.trim())
        .filter((part) => isIP(part) !== 0);
      if (validIps.length > 0) {
        const index = validIps.length - trustedProxyHops;
        const selected = index >= 0 ? validIps[index] : validIps[validIps.length - 1];
        if (selected) return selected;
      }
    }

    const realIp = request.headers.get("x-real-ip")?.trim();
    if (realIp && isIP(realIp) !== 0) {
      return realIp;
    }
  }

  return "127.0.0.1";
}

export class RateLimitExceededError extends CoreOrchestrationError {
  public override readonly retryAfterSeconds: number;

  constructor(retryAfterSeconds: number) {
    super("RATE_LIMITED", `Too many requests. Retry after ${retryAfterSeconds} seconds.`, {
      httpStatus: 429,
      retryable: true,
    });
    this.retryAfterSeconds = retryAfterSeconds;
  }
}

const globalForRateLimit = globalThis as typeof globalThis & {
  __claimliftRateLimitStore?: RateLimitStore;
};

export function getRateLimitStore(): RateLimitStore {
  if (!globalForRateLimit.__claimliftRateLimitStore) {
    globalForRateLimit.__claimliftRateLimitStore = createPostgresRateLimitStore(getPrismaClient());
  }
  return globalForRateLimit.__claimliftRateLimitStore;
}

export async function enforceRateLimit(
  request: Request | NextRequest,
  options: {
    readonly category: RateLimitCategory;
    readonly session?: AuthSessionContext | undefined;
    readonly recipientPublicKey?: string | undefined;
    readonly store?: RateLimitStore | undefined;
    readonly now?: Date | undefined;
  },
): Promise<void> {
  const policy = getRateLimitPolicy(options.category);
  const store = options.store ?? getRateLimitStore();
  const method = request.method.toUpperCase();
  const ipHash = hashIdentifier(extractClientIp(request));

  const bucketKeys: string[] = [`ip:${ipHash}:${method}:${options.category}`];
  if (options.session) {
    bucketKeys.push(
      `sess:${hashIdentifier(options.session.sessionId)}:${method}:${options.category}`,
    );
  }
  const rcpt = options.recipientPublicKey ?? options.session?.publicKey;
  if (rcpt) {
    bucketKeys.push(`rcpt:${hashIdentifier(rcpt)}:${method}:${options.category}`);
  }

  try {
    if (store.consumeMany) {
      const results = await store.consumeMany(
        bucketKeys,
        policy.limit,
        policy.windowMs,
        options.now,
      );
      const denied = results.find((r) => !r.allowed);
      if (denied) {
        throw new RateLimitExceededError(denied.retryAfterSeconds);
      }
      return;
    }
    for (const key of bucketKeys) {
      const res = await store.consume(key, policy.limit, policy.windowMs, options.now);
      if (!res.allowed) {
        throw new RateLimitExceededError(res.retryAfterSeconds);
      }
    }
  } catch (error) {
    if (error instanceof RateLimitExceededError) {
      throw error;
    }
    if (policy.failClosed) {
      throw new CoreOrchestrationError(
        "RATE_LIMITER_UNAVAILABLE",
        "Rate-limiting service unavailable; sensitive operation rejected.",
        { httpStatus: 503, retryable: true },
      );
    }
  }
}

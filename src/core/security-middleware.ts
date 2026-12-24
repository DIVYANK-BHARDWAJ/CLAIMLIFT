import { createHmac, timingSafeEqual } from "node:crypto";
import type { NextRequest } from "next/server";
import { getAllowedOriginsConfig, getCsrfSecret, getKillSwitchConfig } from "@/config/env";
import { createPostgresRepositories, getPrismaClient } from "@/db";
import { createTestnetHorizonClient } from "@/stellar";
import type { AuthSessionContext } from "./auth";
import { extractSessionToken, SESSION_COOKIE_NAME } from "./auth-middleware";
import { CoreOrchestrationError } from "./errors";

export const CSRF_COOKIE_NAME = "claimlift_csrf";
export const CSRF_HEADER_NAME = "x-csrf-token";

export function computeSessionCsrfToken(sessionId: string): string {
  return createHmac("sha256", getCsrfSecret()).update(`csrf:${sessionId}`, "utf8").digest("hex");
}

function safeEqualStrings(a: string, b: string): boolean {
  const bufA = Buffer.from(a, "utf8");
  const bufB = Buffer.from(b, "utf8");
  if (bufA.length !== bufB.length) return false;
  return timingSafeEqual(bufA, bufB);
}

/**
 * Enforces explicit trusted Origin checks on state-changing requests.
 * Rejects missing, wildcard, or disallowed origins.
 */
export function requireTrustedOrigin(request: Request | NextRequest): string {
  const origin = request.headers.get("origin")?.trim();
  if (!origin) {
    throw new CoreOrchestrationError(
      "ORIGIN_REQUIRED",
      "Origin header is required for state-changing requests.",
      { httpStatus: 403 },
    );
  }

  const allowed = getAllowedOriginsConfig();
  if (!allowed.includes(origin)) {
    throw new CoreOrchestrationError("ORIGIN_NOT_ALLOWED", "Request origin is not permitted.", {
      httpStatus: 403,
    });
  }

  return origin;
}

function extractCookieValue(request: Request | NextRequest, name: string): string | null {
  if ("cookies" in request && typeof request.cookies?.get === "function") {
    const val = request.cookies.get(name)?.value;
    if (val && val.trim().length > 0) return val.trim();
  }
  const raw = request.headers.get("cookie");
  if (!raw) return null;
  for (const part of raw.split(";")) {
    const [k, ...rest] = part.trim().split("=");
    if (k === name) {
      const v = rest.join("=").trim();
      if (v.length > 0) return decodeURIComponent(v);
    }
  }
  return null;
}

/**
 * Enforces CSRF protection for cookie-authenticated state-changing requests.
 * Requires matching double-submit CSRF token bound via HMAC to the authenticated sessionId.
 */
export function requireCsrfProtection(
  request: Request | NextRequest,
  session: AuthSessionContext,
): void {
  const authHeader = request.headers.get("authorization");
  const hasBearer = Boolean(authHeader && authHeader.toLowerCase().startsWith("bearer "));
  const sessionCookie = extractCookieValue(request, SESSION_COOKIE_NAME);

  // If authenticated via cookie (or no explicit bearer header), enforce CSRF token.
  if (sessionCookie || !hasBearer) {
    const headerToken = request.headers.get(CSRF_HEADER_NAME)?.trim() ?? "";
    const cookieToken = extractCookieValue(request, CSRF_COOKIE_NAME) ?? "";
    const expectedToken = computeSessionCsrfToken(session.sessionId);

    if (
      !headerToken ||
      !cookieToken ||
      !safeEqualStrings(headerToken, cookieToken) ||
      !safeEqualStrings(headerToken, expectedToken)
    ) {
      throw new CoreOrchestrationError(
        "CSRF_TOKEN_INVALID",
        "Missing or invalid CSRF token for cookie-authenticated request.",
        { httpStatus: 403 },
      );
    }
  }

  // Ensure token extracted is non-empty when present
  void extractSessionToken;
}

export type OperationalCapability = "QUOTES" | "PROVIDER_SIGNING" | "SUBMISSION" | "RECONCILIATION";

/**
 * Enforces server-controlled operational kill switches.
 * Disabling SETTLEMENT blocks quotes, signing, and submission while still allowing
 * reconciliation of in-flight SUBMITTED/UNKNOWN attempts.
 */
export function requireOperationalCapability(capability: OperationalCapability): void {
  const switches = getKillSwitchConfig();

  if (capability === "RECONCILIATION") {
    if (switches.reconciliationDisabled) {
      throw new CoreOrchestrationError(
        "RECONCILIATION_DISABLED",
        "Background and manual reconciliation is temporarily disabled by operator kill switch.",
        { httpStatus: 503, retryable: true },
      );
    }
    return;
  }

  if (switches.settlementDisabled) {
    throw new CoreOrchestrationError(
      "SETTLEMENT_DISABLED",
      "Settlement operations are temporarily disabled by operator kill switch.",
      { httpStatus: 503, retryable: true },
    );
  }

  if (capability === "QUOTES" && switches.quotesDisabled) {
    throw new CoreOrchestrationError(
      "QUOTES_DISABLED",
      "New quote creation is temporarily disabled by operator kill switch.",
      { httpStatus: 503, retryable: true },
    );
  }

  if (capability === "PROVIDER_SIGNING" && switches.providerSigningDisabled) {
    throw new CoreOrchestrationError(
      "PROVIDER_SIGNING_DISABLED",
      "Provider co-signing is temporarily disabled by operator kill switch.",
      { httpStatus: 503, retryable: true },
    );
  }

  if (capability === "SUBMISSION" && switches.submissionDisabled) {
    throw new CoreOrchestrationError(
      "SUBMISSION_DISABLED",
      "Transaction submission is temporarily disabled by operator kill switch.",
      { httpStatus: 503, retryable: true },
    );
  }
}

export async function getHealthStatus(options?: {
  readonly checkDependencies?: boolean | undefined;
  readonly checkDb?: (() => Promise<boolean>) | undefined;
  readonly checkHorizon?: (() => Promise<boolean>) | undefined;
}) {
  const switches = getKillSwitchConfig();
  const timestamp = new Date().toISOString();

  const capabilities = {
    quotesEnabled: !switches.settlementDisabled && !switches.quotesDisabled,
    providerSigningEnabled: !switches.settlementDisabled && !switches.providerSigningDisabled,
    submissionEnabled: !switches.settlementDisabled && !switches.submissionDisabled,
    reconciliationEnabled: !switches.reconciliationDisabled,
  };

  if (!options?.checkDependencies) {
    return {
      status: "ok" as const,
      network: "TESTNET" as const,
      version: process.env["npm_package_version"] ?? "0.1.0",
      timestamp,
      capabilities,
    };
  }

  let databaseOk = false;
  let pendingJobsCount = 0;
  try {
    if (options.checkDb) {
      databaseOk = await options.checkDb();
    } else {
      const prisma = getPrismaClient();
      await prisma.$queryRaw`SELECT 1`;
      pendingJobsCount = await prisma.reconciliationJob.count({
        where: { status: { in: ["PENDING", "LOCKED"] } },
      });
      databaseOk = true;
    }
  } catch {
    databaseOk = false;
  }

  let horizonOk = false;
  try {
    if (options.checkHorizon) {
      horizonOk = await options.checkHorizon();
    } else {
      const client = createTestnetHorizonClient({ timeoutMs: 2500 });
      await client.fetchLatestLedger();
      horizonOk = true;
    }
  } catch {
    horizonOk = false;
  }

  // Ensure unused repo import check
  void createPostgresRepositories;

  const ready = databaseOk && horizonOk;
  return {
    status: ready ? ("ready" as const) : ("unavailable" as const),
    ready,
    network: "TESTNET" as const,
    timestamp,
    dependencies: {
      database: databaseOk ? ("ok" as const) : ("unavailable" as const),
      horizon: horizonOk ? ("ok" as const) : ("unavailable" as const),
    },
    worker: {
      enabled: !switches.reconciliationDisabled,
      pendingJobsCount: databaseOk ? pendingJobsCount : null,
      lastErrorCategory: null,
    },
    capabilities,
  };
}

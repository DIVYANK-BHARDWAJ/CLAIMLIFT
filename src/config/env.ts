export const STELLAR_TESTNET_PASSPHRASE = "Test SDF Network ; September 2015";
export const STELLAR_TESTNET_HORIZON_URL = "https://horizon-testnet.stellar.org";

export type AllowedNetwork = "TESTNET";

export interface PublicNetworkConfig {
  readonly network: AllowedNetwork;
  readonly networkPassphrase: string;
  readonly horizonUrl: string;
}

/**
 * Resolves the public Stellar network configuration.
 * CLAIMLIFT MVP is strictly Testnet-only and rejects unexpected network values.
 */
export function getPublicNetworkConfig(): PublicNetworkConfig {
  const rawNetwork = process.env["NEXT_PUBLIC_STELLAR_NETWORK"] ?? "TESTNET";
  if (rawNetwork !== "TESTNET") {
    throw new Error(
      `Unsupported Stellar network "${rawNetwork}". CLAIMLIFT MVP is strictly Testnet-only.`,
    );
  }

  const networkPassphrase =
    process.env["NEXT_PUBLIC_STELLAR_NETWORK_PASSPHRASE"] ?? STELLAR_TESTNET_PASSPHRASE;
  if (networkPassphrase !== STELLAR_TESTNET_PASSPHRASE) {
    throw new Error(
      "Unexpected Stellar network passphrase. Only Stellar Testnet is permitted in this MVP.",
    );
  }

  const horizonUrl = process.env["NEXT_PUBLIC_HORIZON_URL"] ?? STELLAR_TESTNET_HORIZON_URL;

  return {
    network: "TESTNET",
    networkPassphrase,
    horizonUrl,
  };
}

export interface ServerDatabaseConfig {
  readonly databaseUrl: string;
  readonly webPoolLimit: number;
  readonly workerPoolLimit: number;
  readonly poolTimeoutSeconds: number;
  readonly statementTimeoutMs: number;
  readonly lockTimeoutMs: number;
  readonly pgbouncer: boolean;
}

function parsePostgresUrl(raw: string, varName: string): URL {
  const trimmed = raw.trim();
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error(`${varName} is not a valid PostgreSQL connection URL.`);
  }

  if (parsed.protocol !== "postgres:" && parsed.protocol !== "postgresql:") {
    throw new Error(`${varName} must use the postgres:// or postgresql:// protocol.`);
  }

  if (!parsed.hostname) {
    throw new Error(`${varName} must include a database host.`);
  }

  return parsed;
}

function parseBoundedInt(
  raw: string | undefined,
  fallback: number,
  min: number,
  max: number,
  name: string,
): number {
  if (!raw || raw.trim().length === 0) return fallback;
  const parsed = Number(raw.trim());
  if (!Number.isInteger(parsed) || parsed < min || parsed > max) {
    throw new Error(`${name} must be an integer between ${min} and ${max}.`);
  }
  return parsed;
}

/**
 * Validates server-side PostgreSQL configuration and pool/timeout budgets.
 * Fails closed when DATABASE_URL is missing or malformed; never logs connection strings.
 */
export function getServerDatabaseConfig(): ServerDatabaseConfig {
  const raw = process.env["DATABASE_URL"];
  if (!raw || raw.trim().length === 0) {
    throw new Error("DATABASE_URL is required for PostgreSQL persistence and is not configured.");
  }

  const parsed = parsePostgresUrl(raw, "DATABASE_URL");
  const webPoolLimit = parseBoundedInt(
    process.env["DATABASE_POOL_LIMIT"],
    5,
    1,
    50,
    "DATABASE_POOL_LIMIT",
  );
  const workerPoolLimit = parseBoundedInt(
    process.env["WORKER_DATABASE_POOL_LIMIT"],
    3,
    1,
    20,
    "WORKER_DATABASE_POOL_LIMIT",
  );
  const poolTimeoutSeconds = parseBoundedInt(
    process.env["DATABASE_POOL_TIMEOUT_SECONDS"],
    10,
    1,
    60,
    "DATABASE_POOL_TIMEOUT_SECONDS",
  );
  const statementTimeoutMs = parseBoundedInt(
    process.env["DATABASE_STATEMENT_TIMEOUT_MS"],
    10_000,
    1000,
    60_000,
    "DATABASE_STATEMENT_TIMEOUT_MS",
  );
  const lockTimeoutMs = parseBoundedInt(
    process.env["DATABASE_LOCK_TIMEOUT_MS"],
    3_000,
    500,
    15_000,
    "DATABASE_LOCK_TIMEOUT_MS",
  );

  const rawPgBouncer = process.env["DATABASE_PGBOUNCER"]?.trim().toLowerCase();
  const pgbouncer =
    rawPgBouncer === "true" || (rawPgBouncer !== "false" && parsed.hostname.includes("-pooler."));

  return {
    databaseUrl: parsed.toString(),
    webPoolLimit,
    workerPoolLimit,
    poolTimeoutSeconds,
    statementTimeoutMs,
    lockTimeoutMs,
    pgbouncer,
  };
}

export function getAuthDomainConfig(): string {
  const raw = process.env["CLAIMLIFT_AUTH_DOMAIN"] ?? process.env["NEXT_PUBLIC_APP_DOMAIN"];
  if (raw && raw.trim().length > 0) {
    return raw.trim().toLowerCase();
  }
  return "claimlift.testnet.local";
}

export const DEFAULT_MAX_LEDGER_AGE_SECONDS = 120;

export function getLedgerFreshnessConfig(): { readonly maxLedgerAgeSeconds: number } {
  const raw = process.env["CLAIMLIFT_MAX_LEDGER_AGE_SECONDS"];
  if (!raw || raw.trim().length === 0) {
    return { maxLedgerAgeSeconds: DEFAULT_MAX_LEDGER_AGE_SECONDS };
  }
  const parsed = Number(raw.trim());
  if (!Number.isInteger(parsed) || parsed < 10 || parsed > 3600) {
    throw new Error("CLAIMLIFT_MAX_LEDGER_AGE_SECONDS must be an integer between 10 and 3600.");
  }
  return { maxLedgerAgeSeconds: parsed };
}

export const DEFAULT_SUBMISSION_TIMEOUT_MS = 15_000;
export const DEFAULT_HORIZON_READINESS_TIMEOUT_MS = 4_000;

export function getHorizonReadinessTimeoutMs(): number {
  const raw = process.env["CLAIMLIFT_HORIZON_READINESS_TIMEOUT_MS"];
  if (!raw || raw.trim().length === 0) {
    return DEFAULT_HORIZON_READINESS_TIMEOUT_MS;
  }
  const parsed = Number(raw.trim());
  if (!Number.isInteger(parsed) || parsed < 1000 || parsed > 15_000) {
    throw new Error(
      "CLAIMLIFT_HORIZON_READINESS_TIMEOUT_MS must be an integer between 1000 and 15000.",
    );
  }
  return parsed;
}

/**
 * Number of trusted reverse proxies appending to X-Forwarded-For.
 * Defaults to 0 (do NOT trust client-supplied forwarding headers).
 */
export function getTrustedProxyHops(): number {
  const raw = process.env["CLAIMLIFT_TRUSTED_PROXY_HOPS"];
  if (!raw || raw.trim().length === 0) {
    return 0;
  }
  const parsed = Number(raw.trim());
  if (!Number.isInteger(parsed) || parsed < 0 || parsed > 10) {
    return 0;
  }
  return parsed;
}

export function getSubmissionTimeoutConfig(): { readonly submissionTimeoutMs: number } {
  const raw = process.env["CLAIMLIFT_SUBMISSION_TIMEOUT_MS"];
  if (!raw || raw.trim().length === 0) {
    return { submissionTimeoutMs: DEFAULT_SUBMISSION_TIMEOUT_MS };
  }
  const parsed = Number(raw.trim());
  if (!Number.isInteger(parsed) || parsed < 1000 || parsed > 60_000) {
    throw new Error("CLAIMLIFT_SUBMISSION_TIMEOUT_MS must be an integer between 1000 and 60000.");
  }
  return { submissionTimeoutMs: parsed };
}

export interface WorkerRuntimeConfig {
  readonly pollIntervalMs: number;
  readonly batchSize: number;
  readonly maxRetries: number;
  readonly lockTtlMs: number;
}

export function getWorkerConfig(): WorkerRuntimeConfig {
  const parseBoundedInt = (name: string, def: number, min: number, max: number) => {
    const raw = process.env[name];
    if (!raw || raw.trim().length === 0) return def;
    const val = Number(raw.trim());
    if (!Number.isInteger(val) || val < min || val > max) {
      throw new Error(`${name} must be an integer between ${min} and ${max}.`);
    }
    return val;
  };

  return {
    pollIntervalMs: parseBoundedInt("CLAIMLIFT_WORKER_POLL_INTERVAL_MS", 5_000, 500, 300_000),
    batchSize: parseBoundedInt("CLAIMLIFT_WORKER_BATCH_SIZE", 10, 1, 100),
    maxRetries: parseBoundedInt("CLAIMLIFT_WORKER_MAX_RETRIES", 8, 1, 50),
    lockTtlMs: parseBoundedInt("CLAIMLIFT_WORKER_LOCK_TTL_MS", 30_000, 5_000, 300_000),
  };
}

export function getAllowedOriginsConfig(): readonly string[] {
  const raw = process.env["CLAIMLIFT_ALLOWED_ORIGINS"];
  if (!raw || raw.trim().length === 0) {
    return ["http://localhost:3000", "http://127.0.0.1:3000"];
  }
  const origins = raw
    .split(",")
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
  for (const origin of origins) {
    if (origin === "*") {
      throw new Error("Wildcard '*' is forbidden in CLAIMLIFT_ALLOWED_ORIGINS.");
    }
    const parsed = new URL(origin);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      throw new Error(`Invalid origin protocol in CLAIMLIFT_ALLOWED_ORIGINS: ${origin}`);
    }
  }
  return origins;
}

export function getCsrfSecret(): string {
  const raw = process.env["CLAIMLIFT_CSRF_SECRET"]?.trim();
  const isProd = process.env["NODE_ENV"] === "production";

  if (isProd) {
    if (!raw || raw.length < 32) {
      throw new Error("CLAIMLIFT_CSRF_SECRET must be set to at least 32 characters in production.");
    }
    return raw;
  }

  if (raw && raw.length >= 16) {
    return raw;
  }
  return "claimlift-dev-csrf-secret-testnet-only";
}

export interface KillSwitchState {
  readonly quotesDisabled: boolean;
  readonly providerSigningDisabled: boolean;
  readonly submissionDisabled: boolean;
  readonly reconciliationDisabled: boolean;
  readonly settlementDisabled: boolean;
}

export function getKillSwitchConfig(): KillSwitchState {
  const parseBool = (name: string): boolean => {
    const raw = process.env[name];
    if (!raw || raw.trim().length === 0) return false;
    const norm = raw.trim().toLowerCase();
    if (norm === "true" || norm === "1") return true;
    if (norm === "false" || norm === "0") return false;
    throw new Error(`${name} must be 'true' or 'false'.`);
  };

  return {
    quotesDisabled: parseBool("CLAIMLIFT_DISABLE_QUOTES"),
    providerSigningDisabled: parseBool("CLAIMLIFT_DISABLE_PROVIDER_SIGNING"),
    submissionDisabled: parseBool("CLAIMLIFT_DISABLE_SUBMISSION"),
    reconciliationDisabled: parseBool("CLAIMLIFT_DISABLE_RECONCILIATION"),
    settlementDisabled: parseBool("CLAIMLIFT_DISABLE_SETTLEMENT"),
  };
}

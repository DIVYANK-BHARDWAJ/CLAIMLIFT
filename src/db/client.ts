import { Prisma, PrismaClient } from "@prisma/client";
import { getServerDatabaseConfig } from "@/config/env";
import { CoreOrchestrationError } from "@/core/errors";

export type DatabaseProcessRole = "WEB" | "WORKER";

export interface PoolBudgetInfo {
  readonly role: DatabaseProcessRole;
  readonly connectionLimit: number;
  readonly poolTimeoutSeconds: number;
  readonly pgbouncer: boolean;
  readonly statementTimeoutMs: number;
  readonly lockTimeoutMs: number;
}

const globalForPrisma = globalThis as typeof globalThis & {
  __claimliftPrisma?: PrismaClient;
  __claimliftDbProcessRole?: DatabaseProcessRole;
  __claimliftDbGeneration?: number;
};

/**
 * Applies explicit Prisma connection-pool and Neon PgBouncer parameters in memory.
 * Never logs or mutates environment variables.
 */
export function buildPooledDatabaseUrl(
  rawUrl: string,
  role: DatabaseProcessRole = "WEB",
): { readonly url: string; readonly budget: PoolBudgetInfo } {
  const cfg = getServerDatabaseConfig();
  const parsed = new URL(rawUrl);
  const connectionLimit = role === "WORKER" ? cfg.workerPoolLimit : cfg.webPoolLimit;

  if (!parsed.searchParams.has("connection_limit")) {
    parsed.searchParams.set("connection_limit", String(connectionLimit));
  }
  if (!parsed.searchParams.has("pool_timeout")) {
    parsed.searchParams.set("pool_timeout", String(cfg.poolTimeoutSeconds));
  }
  if (cfg.pgbouncer && !parsed.searchParams.has("pgbouncer")) {
    parsed.searchParams.set("pgbouncer", "true");
  }

  return {
    url: parsed.toString(),
    budget: {
      role,
      connectionLimit,
      poolTimeoutSeconds: cfg.poolTimeoutSeconds,
      pgbouncer: cfg.pgbouncer,
      statementTimeoutMs: cfg.statementTimeoutMs,
      lockTimeoutMs: cfg.lockTimeoutMs,
    },
  };
}

/**
 * Creates a new PrismaClient bound to an explicit or env-configured PostgreSQL URL
 * with explicit pool limits. Never logs DATABASE_URL.
 */
export function createPrismaClient(
  databaseUrl?: string,
  role: DatabaseProcessRole = "WEB",
): PrismaClient {
  const baseUrl = databaseUrl ?? getServerDatabaseConfig().databaseUrl;
  const { url } = buildPooledDatabaseUrl(baseUrl, role);
  return new PrismaClient({
    datasources: {
      db: { url },
    },
    log: process.env["NODE_ENV"] === "development" ? ["warn", "error"] : ["error"],
  });
}

/**
 * Returns the shared server-side PrismaClient singleton for the current process role.
 * Fails closed if DATABASE_URL is missing or invalid.
 */
export function getPrismaClient(role: DatabaseProcessRole = "WEB"): PrismaClient {
  if (!globalForPrisma.__claimliftPrisma) {
    globalForPrisma.__claimliftPrisma = createPrismaClient(undefined, role);
    globalForPrisma.__claimliftDbProcessRole = role;
    globalForPrisma.__claimliftDbGeneration = (globalForPrisma.__claimliftDbGeneration ?? 0) + 1;
  }
  return globalForPrisma.__claimliftPrisma;
}

export function getPrismaGeneration(): number {
  return globalForPrisma.__claimliftDbGeneration ?? 0;
}

export function getConnectionPoolConfig(role: DatabaseProcessRole = "WEB"): PoolBudgetInfo {
  const cfg = getServerDatabaseConfig();
  return buildPooledDatabaseUrl(cfg.databaseUrl, role).budget;
}

export function isDatabaseConnectivityError(error: unknown): boolean {
  if (error instanceof Prisma.PrismaClientInitializationError) {
    return true;
  }
  if (
    error instanceof Prisma.PrismaClientKnownRequestError &&
    (error.code === "P1001" ||
      error.code === "P1002" ||
      error.code === "P1008" ||
      error.code === "P1017")
  ) {
    return true;
  }
  const msg = error instanceof Error ? error.message : "";
  return /endpoint is disabled|suspended|can't reach database server|connection refused|connection terminated|etimedout|econnreset|econnrefused/i.test(
    msg,
  );
}

/**
 * Verifies the authoritative PostgreSQL connection with `SELECT 1`.
 * FAILS CLOSED if the authoritative database is unavailable — never fails over to an
 * unreplicated or empty backup database (preventing split-brain and lost reservations/attempts).
 */
export async function ensureActiveDatabaseConnection(
  role: DatabaseProcessRole = "WEB",
): Promise<"PRIMARY"> {
  const client = getPrismaClient(role);
  try {
    await client.$queryRaw`SELECT 1`;
    return "PRIMARY";
  } catch (error) {
    if (isDatabaseConnectivityError(error)) {
      throw new CoreOrchestrationError(
        "DATABASE_UNAVAILABLE",
        "Authoritative database is temporarily unavailable; failing closed to protect settlement integrity.",
        { httpStatus: 503, retryable: true, retryAfterSeconds: 5, cause: error },
      );
    }
    throw error;
  }
}

export async function disconnectPrismaClient(): Promise<void> {
  if (globalForPrisma.__claimliftPrisma) {
    await globalForPrisma.__claimliftPrisma.$disconnect();
    delete globalForPrisma.__claimliftPrisma;
    delete globalForPrisma.__claimliftDbProcessRole;
  }
}

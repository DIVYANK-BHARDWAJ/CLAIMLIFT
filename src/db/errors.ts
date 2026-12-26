import { Prisma } from "@prisma/client";
import { CoreOrchestrationError } from "@/core/errors";

function extractSqlStateCode(error: unknown): string | undefined {
  if (!error || typeof error !== "object") return undefined;
  const meta = (error as { meta?: unknown }).meta;
  if (meta && typeof meta === "object" && "code" in meta && typeof meta.code === "string") {
    return meta.code;
  }
  if ("code" in error && typeof (error as { code?: unknown }).code === "string") {
    return (error as { code: string }).code;
  }
  return undefined;
}

/**
 * Translates Prisma / PostgreSQL errors into safe CoreOrchestrationError instances.
 * Never leaks raw SQL, constraint names, stack traces, or connection credentials.
 */
export function mapDatabaseError(
  error: unknown,
  fallbackMessage = "A persistence error occurred.",
): CoreOrchestrationError {
  if (error instanceof CoreOrchestrationError) {
    return error;
  }

  const sqlState = extractSqlStateCode(error);
  const rawMessage = error instanceof Error ? error.message : "";

  if (error instanceof Prisma.PrismaClientKnownRequestError) {
    if (error.code === "P2002") {
      return new CoreOrchestrationError(
        "IDEMPOTENCY_CONFLICT",
        "A conflicting record already exists for this unique key.",
        { httpStatus: 409 },
      );
    }
    if (error.code === "P2025") {
      return new CoreOrchestrationError(
        "ATTEMPT_NOT_FOUND",
        "The requested record was not found.",
        { httpStatus: 404 },
      );
    }
    if (error.code === "P2034") {
      return new CoreOrchestrationError(
        "ATTEMPT_LEASE_CONFLICT",
        "Concurrent modification conflict; please retry shortly.",
        { httpStatus: 409, retryable: true, retryAfterSeconds: 1 },
      );
    }
    if (error.code === "P2024") {
      return new CoreOrchestrationError(
        "DATABASE_POOL_EXHAUSTED",
        "Database connection pool is temporarily busy; please retry shortly.",
        { httpStatus: 503, retryable: true, retryAfterSeconds: 2 },
      );
    }
    if (error.code === "P2028") {
      return new CoreOrchestrationError(
        "DATABASE_TIMEOUT",
        "Database transaction timed out under concurrency; please retry shortly.",
        { httpStatus: 503, retryable: true, retryAfterSeconds: 2 },
      );
    }
    if (
      error.code === "P1001" ||
      error.code === "P1002" ||
      error.code === "P1008" ||
      error.code === "P1017"
    ) {
      return new CoreOrchestrationError(
        "DATABASE_UNAVAILABLE",
        "Database connection is temporarily unavailable; please retry shortly.",
        { httpStatus: 503, retryable: true, retryAfterSeconds: 5 },
      );
    }
  }

  if (
    error instanceof Prisma.PrismaClientInitializationError ||
    error instanceof Prisma.PrismaClientRustPanicError
  ) {
    return new CoreOrchestrationError(
      "DATABASE_UNAVAILABLE",
      "Database service is temporarily unavailable; please retry shortly.",
      { httpStatus: 503, retryable: true, retryAfterSeconds: 5 },
    );
  }

  // PostgreSQL SQLSTATE / transient driver failures
  if (
    sqlState === "55P03" ||
    /lock timeout|canceling statement due to lock timeout|could not obtain lock/i.test(rawMessage)
  ) {
    return new CoreOrchestrationError(
      "DATABASE_LOCK_TIMEOUT",
      "Database lock wait timed out under high concurrency; please retry shortly.",
      { httpStatus: 503, retryable: true, retryAfterSeconds: 1 },
    );
  }

  if (
    sqlState === "40P01" ||
    sqlState === "40001" ||
    /deadlock detected|could not serialize access/i.test(rawMessage)
  ) {
    return new CoreOrchestrationError(
      "ATTEMPT_LEASE_CONFLICT",
      "Concurrent database transaction conflict; please retry shortly.",
      { httpStatus: 409, retryable: true, retryAfterSeconds: 1 },
    );
  }

  if (
    sqlState === "57014" ||
    /statement timeout|canceling statement due to statement timeout|transaction already closed/i.test(
      rawMessage,
    )
  ) {
    return new CoreOrchestrationError(
      "DATABASE_TIMEOUT",
      "Database operation timed out; please retry shortly.",
      { httpStatus: 503, retryable: true, retryAfterSeconds: 2 },
    );
  }

  if (
    (sqlState && sqlState.startsWith("08")) ||
    sqlState === "ECONNREFUSED" ||
    sqlState === "ETIMEDOUT" ||
    sqlState === "ECONNRESET" ||
    /can't reach database server|connection terminated|connection refused/i.test(rawMessage)
  ) {
    return new CoreOrchestrationError(
      "DATABASE_UNAVAILABLE",
      "Database connection is temporarily unavailable; please retry shortly.",
      { httpStatus: 503, retryable: true, retryAfterSeconds: 5 },
    );
  }

  return new CoreOrchestrationError("PERSISTENCE_ERROR", fallbackMessage, {
    httpStatus: 500,
    retryable: true,
  });
}

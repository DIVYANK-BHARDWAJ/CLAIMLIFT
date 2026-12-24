import { Prisma } from "@prisma/client";
import { CoreOrchestrationError } from "@/core/errors";

/**
 * Translates Prisma / PostgreSQL errors into safe CoreOrchestrationError instances.
 * Never leaks raw SQL, constraint names, or connection credentials.
 */
export function mapDatabaseError(
  error: unknown,
  fallbackMessage = "A persistence error occurred.",
): CoreOrchestrationError {
  if (error instanceof CoreOrchestrationError) {
    return error;
  }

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
        { httpStatus: 409, retryable: true },
      );
    }
  }

  return new CoreOrchestrationError("PERSISTENCE_ERROR", fallbackMessage, {
    httpStatus: 500,
    retryable: true,
  });
}

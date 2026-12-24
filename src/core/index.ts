/**
 * Core backend orchestration layer entry point.
 *
 * Server-only orchestration, idempotency, leasing, dual-signature coordination,
 * hash-first reconciliation, verifiable receipt generation, and Member 2 ports.
 */
export const CORE_SERVICE_VERSION = "0.5.0";

export { CoreOrchestrationError, isCoreOrchestrationError, type CoreErrorCode } from "./errors";

export * from "./ports";

export {
  checkIdempotency,
  computeRequestBodyDigest,
  recordIdempotency,
  withAttemptLease,
  type IdempotencyCheckResult,
} from "./idempotency";

export {
  assertQuoteValidForUse,
  createQuoteService,
  isQuoteExpired,
  type AssertQuoteMatchInput,
  type CreateQuoteInput,
  type QuoteServiceDeps,
} from "./quote-service";

export {
  coordinateProviderCoSign,
  quoteToExpectedTerms,
  verifyRecipientSignedTransaction,
  type VerifiedDualSignedResult,
} from "./dual-sig-coordinator";

export {
  createHorizonTestnetSubmitter,
  reconcileAttemptByHash,
  type ReconcileResult,
} from "./reconciliation";

export {
  createRecoveryOrchestrator,
  type OrchestrationDeps,
  type RecoveryOrchestrator,
} from "./orchestration";

export {
  createInMemoryDevStores,
  createOfflineProviderCatalog,
} from "./dev-adapters/in-memory-stores";

export { getRecoveryOrchestrator } from "./runtime";

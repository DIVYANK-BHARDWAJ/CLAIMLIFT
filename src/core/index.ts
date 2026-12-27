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
  reconcileSelfRecoveryAttemptByHash,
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

export {
  AUTH_CHALLENGE_TTL_MS,
  AUTH_SESSION_TTL_MS,
  createAuthService,
  DEFAULT_RECIPIENT_AUTH_PURPOSE,
  getAuthService,
  hashSessionToken,
  PROVIDER_AUTH_PURPOSE,
  type AuthActorType,
  type AuthPurpose,
  type AuthService,
  type AuthSessionContext,
  type IssuedAuthChallenge,
} from "./auth";

export {
  extractSessionToken,
  requireAuth,
  requireProviderAuth,
  requireRecipientAuth,
  requireResourceOwner,
  SESSION_COOKIE_NAME,
  type OwnedResource,
} from "./auth-middleware";

export { verifyPreSignConditions, type PreSignRecheckDeps } from "./pre-sign-recheck";

export {
  createStructuredLogger,
  redactSensitiveString,
  redactSensitiveValue,
  type StructuredLogEntry,
  type StructuredLogger,
  type StructuredLogLevel,
} from "./logger";

export {
  computeRetryBackoffMs,
  createReconciliationWorker,
  isRetryableReconciliationError,
  type ReconciliationWorkerDeps,
  type WorkerTickSummary,
} from "./worker";

export {
  createInMemoryRateLimitStore,
  enforceRateLimit,
  extractClientIp,
  getRateLimitPolicy,
  getRateLimitStore,
  RateLimitExceededError,
  type RateLimitCategory,
  type RateLimitConsumeResult,
  type RateLimitPolicy,
  type RateLimitStore,
} from "./rate-limit";

export {
  computeSessionCsrfToken,
  checkHorizonReadinessCached,
  CSRF_COOKIE_NAME,
  CSRF_HEADER_NAME,
  getHealthStatus,
  requireCsrfProtection,
  requireOperationalCapability,
  requireTrustedOrigin,
  resetReadinessHorizonCacheForTests,
  type OperationalCapability,
} from "./security-middleware";

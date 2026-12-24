import type { RecoveryReceipt } from "@/domain";
import type {
  AttemptLease,
  AttemptLeaseStore,
  AttemptRepository,
  IdempotencyRecord,
  IdempotencyStore,
  ProviderCatalogPort,
  QuoteRepository,
  QuoteStatus,
  ReceiptRepository,
  StoredRecoveryAttempt,
  StoredRecoveryQuote,
} from "@/core/ports";

/**
 * DEV ONLY — EPHEMERAL IN-MEMORY ADAPTERS.
 *
 * These implementations exist solely to wire the orchestration API routes
 * until Member 2 plugs in PostgreSQL repositories implementing the exact same ports.
 * Data is cleared on every server restart. Do NOT use for production persistence.
 */
export function createInMemoryDevStores() {
  const quotes = new Map<string, StoredRecoveryQuote>();
  const attempts = new Map<string, StoredRecoveryAttempt>();
  const receiptsByHash = new Map<string, RecoveryReceipt>();
  const idempotency = new Map<string, IdempotencyRecord>();
  const leases = new Map<string, AttemptLease>();

  const quoteRepo: QuoteRepository = {
    async create(quote) {
      quotes.set(quote.quoteId, quote);
    },
    async getById(quoteId) {
      return quotes.get(quoteId) ?? null;
    },
    async updateStatus(quoteId, status: QuoteStatus) {
      const existing = quotes.get(quoteId);
      if (existing) {
        quotes.set(quoteId, { ...existing, status });
      }
    },
  };

  const attemptRepo: AttemptRepository = {
    async create(attempt) {
      attempts.set(attempt.attemptId, attempt);
    },
    async getById(attemptId) {
      return attempts.get(attemptId) ?? null;
    },
    async save(attempt) {
      attempts.set(attempt.attemptId, attempt);
    },
    async listByRecipient(recipientPublicKey) {
      return Array.from(attempts.values()).filter(
        (a) => a.recipientPublicKey === recipientPublicKey,
      );
    },
    async listAll() {
      return Array.from(attempts.values()).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    },
  };

  const receiptRepo: ReceiptRepository = {
    async save(receipt) {
      receiptsByHash.set(receipt.txHash, receipt);
    },
    async getByTxHash(txHash) {
      return receiptsByHash.get(txHash) ?? null;
    },
    async listAll() {
      return Array.from(receiptsByHash.values()).sort((a, b) =>
        b.verifiedAt.localeCompare(a.verifiedAt),
      );
    },
  };

  const idempotencyKey = (sessionId: string, endpoint: string, key: string) =>
    `${sessionId}::${endpoint}::${key}`;

  const idempotencyStore: IdempotencyStore = {
    async get(sessionId, endpoint, key) {
      return idempotency.get(idempotencyKey(sessionId, endpoint, key)) ?? null;
    },
    async put(record) {
      idempotency.set(
        idempotencyKey(record.sessionId, record.endpoint, record.idempotencyKey),
        record,
      );
    },
  };

  const leaseStore: AttemptLeaseStore = {
    async acquire(attemptId, ownerToken, ttlMs) {
      const now = Date.now();
      const existing = leases.get(attemptId);
      if (existing && existing.expiresAtMs > now && existing.ownerToken !== ownerToken) {
        return false;
      }
      leases.set(attemptId, { attemptId, ownerToken, expiresAtMs: now + ttlMs });
      return true;
    },
    async release(attemptId, ownerToken) {
      const existing = leases.get(attemptId);
      if (existing && existing.ownerToken === ownerToken) {
        leases.delete(attemptId);
      }
    },
  };

  return { quoteRepo, attemptRepo, receiptRepo, idempotencyStore, leaseStore };
}

/**
 * Default ProviderCatalogPort when no live provider inventory service is connected.
 * Returns null so the API honestly reports PROVIDER_UNAVAILABLE instead of fake quotes.
 */
export function createOfflineProviderCatalog(): ProviderCatalogPort {
  return {
    async getQuoteOfferForClaim() {
      return null;
    },
  };
}

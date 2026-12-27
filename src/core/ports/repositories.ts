import type { RecoveryAttempt, RecoveryQuote, RecoveryReceipt } from "@/domain";

export type QuoteStatus = "ACTIVE" | "ACCEPTED" | "EXPIRED" | "CANCELLED";

export interface StoredRecoveryQuote extends RecoveryQuote {
  readonly status: QuoteStatus;
  readonly sessionId: string;
}

export interface StoredRecoveryAttempt extends RecoveryAttempt {
  /**
   * Draft canonical XDR prepared before signing (null until DRAFTED).
   */
  readonly draftTxXdr: string | null;
  /**
   * Recipient-signed XDR (null until RECIPIENT_SIGNED).
   */
  readonly recipientSignedTxXdr: string | null;
  /**
   * Dual-signed XDR ready for submission (null until PROVIDER_SIGNED).
   */
  readonly signedTxXdr: string | null;
}

export interface IdempotencyRecord {
  readonly sessionId: string;
  readonly endpoint: string;
  readonly idempotencyKey: string;
  readonly requestBodyDigest: string;
  readonly attemptId: string;
  readonly createdAt: string;
}

export interface AttemptLease {
  readonly attemptId: string;
  readonly ownerToken: string;
  readonly expiresAtMs: number;
}

/**
 * Persistence interfaces (ports) for Member 2's PostgreSQL implementation.
 * Core orchestration depends only on these contracts.
 */
export interface QuoteRepository {
  create(quote: StoredRecoveryQuote): Promise<void>;
  getById(quoteId: string): Promise<StoredRecoveryQuote | null>;
  updateStatus(quoteId: string, status: QuoteStatus): Promise<void>;
}

export interface PaginationOptions {
  readonly cursor?: string | undefined;
  readonly limit?: number | undefined;
  readonly sessionId?: string | undefined;
  readonly status?: string | undefined;
}

export interface PaginatedResult<T> {
  readonly items: readonly T[];
  readonly nextCursor: string | null;
  readonly hasMore: boolean;
  readonly limit: number;
}

export interface AttemptSummaryStats {
  readonly totalAttempts: number;
  readonly statusCounts: Record<string, number>;
}

export interface AttemptRepository {
  create(attempt: StoredRecoveryAttempt): Promise<void>;
  getById(attemptId: string): Promise<StoredRecoveryAttempt | null>;
  save(attempt: StoredRecoveryAttempt): Promise<void>;
  listByRecipient(recipientPublicKey: string): Promise<readonly StoredRecoveryAttempt[]>;
  listAll(): Promise<readonly StoredRecoveryAttempt[]>;
  listByRecipientPage?(
    recipientPublicKey: string,
    options?: PaginationOptions,
  ): Promise<PaginatedResult<StoredRecoveryAttempt>>;
  getSummaryStats?(): Promise<AttemptSummaryStats>;
}

export interface ReceiptRepository {
  save(receipt: RecoveryReceipt): Promise<void>;
  getByTxHash(txHash: string): Promise<RecoveryReceipt | null>;
  listAll(): Promise<readonly RecoveryReceipt[]>;
  countAll?(): Promise<number>;
}

export interface IdempotencyStore {
  get(
    sessionId: string,
    endpoint: string,
    idempotencyKey: string,
  ): Promise<IdempotencyRecord | null>;
  put(record: IdempotencyRecord): Promise<void>;
}

export interface AttemptLeaseStore {
  acquire(attemptId: string, ownerToken: string, ttlMs: number): Promise<boolean>;
  release(attemptId: string, ownerToken: string): Promise<void>;
}

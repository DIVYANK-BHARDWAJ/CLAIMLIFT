import { randomUUID } from "node:crypto";
import {
  mustReconcileBeforeRetry,
  transitionRecoveryAttempt,
  type RecoveryReceipt,
} from "@/domain";
import {
  buildCanonicalRecoveryTransaction,
  buildRecoveryTxParamsFromQuote,
  type StellarHorizonClient,
} from "@/stellar";
import { coordinateProviderCoSign, verifyRecipientSignedTransaction } from "./dual-sig-coordinator";
import { CoreOrchestrationError } from "./errors";
import {
  checkIdempotency,
  computeRequestBodyDigest,
  recordIdempotency,
  withAttemptLease,
} from "./idempotency";
import { requireOperationalCapability } from "./security-middleware";
import type {
  AttemptLeaseStore,
  AttemptRepository,
  IdempotencyStore,
  ProviderCatalogPort,
  ProviderSignerPort,
  QuoteRepository,
  ReceiptRepository,
  StellarSubmitterPort,
  StoredRecoveryAttempt,
  StoredRecoveryQuote,
} from "./ports";
import {
  assertQuoteValidForUse,
  createQuoteService,
  type AssertQuoteMatchInput,
  type CreateQuoteInput,
} from "./quote-service";
import { reconcileAttemptByHash } from "./reconciliation";

export interface AcceptQuoteTxInput {
  readonly sessionId: string;
  readonly endpoint: string;
  readonly idempotencyKey: string;
  readonly requestBodyDigest: string;
  readonly quoteId: string;
  readonly expected: AssertQuoteMatchInput;
  readonly now: Date;
  readonly buildAttempt: (quote: StoredRecoveryQuote) => StoredRecoveryAttempt;
}

export interface OrchestrationDeps {
  readonly quotes: QuoteRepository;
  readonly attempts: AttemptRepository;
  readonly receipts: ReceiptRepository;
  readonly idempotency: IdempotencyStore;
  readonly leases: AttemptLeaseStore;
  readonly providerCatalog: ProviderCatalogPort;
  readonly providerSigner: ProviderSignerPort;
  readonly submitter: StellarSubmitterPort;
  readonly horizonClient: StellarHorizonClient;
  readonly persistenceMode?: "POSTGRESQL" | "EPHEMERAL_IN_MEMORY_DEV" | undefined;
  readonly acceptQuoteAndCreateAttemptTx?:
    ((input: AcceptQuoteTxInput) => Promise<StoredRecoveryAttempt>) | undefined;
  readonly createQuoteWithReservationTx?:
    ((quote: StoredRecoveryQuote) => Promise<void>) | undefined;
  readonly onReservationReleased?:
    ((quoteId: string, reason: string) => Promise<unknown>) | undefined;
  readonly onReservationConsumed?: ((quoteId: string) => Promise<unknown>) | undefined;
  readonly onEnqueueReconciliation?:
    ((attemptId: string, expectedTxHash: string) => Promise<unknown>) | undefined;
  readonly preSignRecheck?:
    | ((input: {
        readonly attempt: StoredRecoveryAttempt;
        readonly quote: StoredRecoveryQuote;
      }) => Promise<void>)
    | undefined;
  readonly onAuditEvent?:
    | ((input: {
        readonly actorType: string;
        readonly action: string;
        readonly resourceType: string;
        readonly resourceId: string;
        readonly safeMetadata?: Record<string, string | number | boolean | null>;
      }) => Promise<unknown>)
    | undefined;
  readonly now?: (() => Date) | undefined;
}

export function createRecoveryOrchestrator(deps: OrchestrationDeps) {
  const getNow = deps.now ?? (() => new Date());
  const nowIso = () => getNow().toISOString();
  const quoteService = createQuoteService({
    quotes: deps.quotes,
    providerCatalog: deps.providerCatalog,
    createQuoteWithReservationTx: deps.createQuoteWithReservationTx,
    onQuoteReleased: deps.onReservationReleased,
    now: getNow,
  });

  async function requireAttempt(attemptId: string): Promise<StoredRecoveryAttempt> {
    const attempt = await deps.attempts.getById(attemptId);
    if (attempt === null) {
      throw new CoreOrchestrationError(
        "ATTEMPT_NOT_FOUND",
        `Recovery attempt "${attemptId}" was not found.`,
        { httpStatus: 404 },
      );
    }
    return attempt;
  }

  async function requireQuoteForAttempt(
    attempt: StoredRecoveryAttempt,
  ): Promise<StoredRecoveryQuote> {
    if (!attempt.quoteId) {
      throw new CoreOrchestrationError(
        "QUOTE_NOT_FOUND",
        `Attempt "${attempt.attemptId}" has no associated quote.`,
        { httpStatus: 409 },
      );
    }
    return quoteService.getQuote(attempt.quoteId);
  }

  function carryXdr(
    updated: ReturnType<typeof transitionRecoveryAttempt>,
    prev: StoredRecoveryAttempt,
    overrides?: {
      readonly draftTxXdr?: string | null | undefined;
      readonly recipientSignedTxXdr?: string | null | undefined;
      readonly signedTxXdr?: string | null | undefined;
    },
  ): StoredRecoveryAttempt {
    return {
      ...updated,
      draftTxXdr: overrides?.draftTxXdr !== undefined ? overrides.draftTxXdr : prev.draftTxXdr,
      recipientSignedTxXdr:
        overrides?.recipientSignedTxXdr !== undefined
          ? overrides.recipientSignedTxXdr
          : prev.recipientSignedTxXdr,
      signedTxXdr: overrides?.signedTxXdr !== undefined ? overrides.signedTxXdr : prev.signedTxXdr,
    };
  }

  return {
    createQuote(input: CreateQuoteInput): Promise<StoredRecoveryQuote> {
      requireOperationalCapability("QUOTES");
      return quoteService.createQuote(input);
    },

    getQuote(quoteId: string): Promise<StoredRecoveryQuote> {
      return quoteService.getQuote(quoteId);
    },

    getAttempt(attemptId: string): Promise<StoredRecoveryAttempt> {
      return requireAttempt(attemptId);
    },

    async getReceiptByTxHash(txHash: string): Promise<RecoveryReceipt | null> {
      return deps.receipts.getByTxHash(txHash);
    },

    async listAttempts(filter?: {
      readonly recipientPublicKey?: string | undefined;
      readonly sessionId?: string | undefined;
      readonly status?: string | undefined;
    }): Promise<readonly StoredRecoveryAttempt[]> {
      let items = filter?.recipientPublicKey
        ? await deps.attempts.listByRecipient(filter.recipientPublicKey)
        : await deps.attempts.listAll();
      if (filter?.sessionId) {
        items = items.filter((a) => a.sessionId === filter.sessionId);
      }
      if (!filter?.status || filter.status === "ALL") {
        return items;
      }
      return items.filter((a) => a.status === filter.status);
    },

    async listAttemptsPaginated(filter: {
      readonly recipientPublicKey: string;
      readonly sessionId?: string | undefined;
      readonly status?: string | undefined;
      readonly cursor?: string | undefined;
      readonly limit?: number | undefined;
    }) {
      if (deps.attempts.listByRecipientPage) {
        return deps.attempts.listByRecipientPage(filter.recipientPublicKey, {
          sessionId: filter.sessionId,
          status: filter.status,
          cursor: filter.cursor,
          limit: filter.limit,
        });
      }
      const all = await this.listAttempts(filter);
      const limit = Math.min(100, Math.max(1, filter.limit ?? 25));
      return {
        items: all.slice(0, limit),
        nextCursor: null,
        hasMore: false,
        limit,
      };
    },

    async getSummary(options?: { readonly recipientPublicKey?: string | null | undefined }) {
      const pendingStatuses = [
        "CREATED",
        "ELIGIBILITY_CHECKED",
        "QUOTED",
        "ACCEPTED",
        "DRAFTED",
        "RECIPIENT_SIGNED",
        "PROVIDER_SIGNED",
        "SUBMITTED",
        "UNKNOWN",
      ];
      const failedOrExpiredStatuses = ["FAILED", "REJECTED", "EXPIRED", "CANCELLED"];

      if (deps.attempts.getSummaryStats && deps.receipts.countAll) {
        const [stats, recentAttempts, verifiedReceipts] = await Promise.all([
          deps.attempts.getSummaryStats(),
          options?.recipientPublicKey
            ? deps.attempts.listByRecipient
              ? deps.attempts.listByRecipient(options.recipientPublicKey)
              : deps.attempts
                  .listAll()
                  .then((rows) =>
                    rows.filter((r) => r.recipientPublicKey === options.recipientPublicKey),
                  )
            : Promise.resolve([]),
          deps.receipts.countAll(),
        ]);
        let pendingAttempts = 0;
        let failedOrExpiredAttempts = 0;
        for (const s of pendingStatuses) pendingAttempts += stats.statusCounts[s] ?? 0;
        for (const s of failedOrExpiredStatuses) failedOrExpiredAttempts += stats.statusCounts[s] ?? 0;
        return {
          persistenceMode: deps.persistenceMode ?? ("EPHEMERAL_IN_MEMORY_DEV" as const),
          totalAttempts: stats.totalAttempts,
          confirmedRecoveries: stats.statusCounts["CONFIRMED"] ?? 0,
          pendingAttempts,
          failedOrExpiredAttempts,
          verifiedReceipts,
          recentAttempts: recentAttempts.slice(0, 5),
        };
      }

      const [attempts, receipts] = await Promise.all([
        deps.attempts.listAll(),
        deps.receipts.listAll(),
      ]);

      const pendingSet = new Set(pendingStatuses);
      const failedSet = new Set(failedOrExpiredStatuses);

      return {
        persistenceMode: deps.persistenceMode ?? ("EPHEMERAL_IN_MEMORY_DEV" as const),
        totalAttempts: attempts.length,
        confirmedRecoveries: attempts.filter((a) => a.status === "CONFIRMED").length,
        pendingAttempts: attempts.filter((a) => pendingSet.has(a.status)).length,
        failedOrExpiredAttempts: attempts.filter((a) => failedSet.has(a.status)).length,
        verifiedReceipts: receipts.filter((r) => r.verificationStatus === "VERIFIED").length,
        recentAttempts: attempts.slice(0, 5),
      };
    },

    /**
     * Accepts a valid, unexpired quote and creates a recovery attempt idempotently.
     * Advances CREATED -> ELIGIBILITY_CHECKED -> QUOTED -> ACCEPTED using the state machine.
     */
    async acceptQuoteAndCreateAttempt(input: {
      readonly sessionId: string;
      readonly idempotencyKey: string;
      readonly quoteId: string;
      readonly expected: AssertQuoteMatchInput;
    }): Promise<StoredRecoveryAttempt> {
      const endpoint = "POST /api/v1/attempts";
      const trimmedKey = input.idempotencyKey.trim();
      if (trimmedKey.length < 8 || trimmedKey.length > 128) {
        throw new CoreOrchestrationError(
          "INVALID_REQUEST",
          "Idempotency key must be between 8 and 128 characters.",
          { httpStatus: 400 },
        );
      }

      const payload = { quoteId: input.quoteId, ...input.expected };
      const buildAttemptFromQuote = (
        quote: StoredRecoveryQuote,
        requestBodyDigest: string,
      ): StoredRecoveryAttempt => {
        const timestamp = nowIso();
        const attemptId = `att_${randomUUID()}`;
        let attempt: StoredRecoveryAttempt = {
          attemptId,
          sessionId: input.sessionId,
          idempotencyKey: trimmedKey,
          requestBodyDigest,
          network: "TESTNET",
          recipientPublicKey: quote.recipientPublicKey,
          balanceId: quote.balanceId,
          asset: quote.asset,
          status: "CREATED",
          quoteId: quote.quoteId,
          txBodyHash: null,
          expectedTxHash: null,
          ledgerSequence: null,
          lastErrorCode: null,
          reconciliationAttempts: 0,
          createdAt: timestamp,
          updatedAt: timestamp,
          history: [],
          draftTxXdr: null,
          recipientSignedTxXdr: null,
          signedTxXdr: null,
        };

        attempt = carryXdr(
          transitionRecoveryAttempt(attempt, {
            to: "ELIGIBILITY_CHECKED",
            reason: "Quote originated from eligible deterministic diagnosis.",
            actor: "SYSTEM",
            timestamp,
          }),
          attempt,
        );
        attempt = carryXdr(
          transitionRecoveryAttempt(attempt, {
            to: "QUOTED",
            reason: "Bound attempt to validated provider recovery quote.",
            actor: "SYSTEM",
            timestamp,
            quoteId: quote.quoteId,
          }),
          attempt,
        );
        attempt = carryXdr(
          transitionRecoveryAttempt(attempt, {
            to: "ACCEPTED",
            reason: "Recipient accepted exact quote terms.",
            actor: "RECIPIENT",
            timestamp,
          }),
          attempt,
        );
        return attempt;
      };

      if (deps.acceptQuoteAndCreateAttemptTx) {
        const requestBodyDigest = computeRequestBodyDigest(payload);
        return deps.acceptQuoteAndCreateAttemptTx({
          sessionId: input.sessionId,
          endpoint,
          idempotencyKey: trimmedKey,
          requestBodyDigest,
          quoteId: input.quoteId,
          expected: input.expected,
          now: getNow(),
          buildAttempt: (quote) => buildAttemptFromQuote(quote, requestBodyDigest),
        });
      }

      const idem = await checkIdempotency(deps.idempotency, {
        sessionId: input.sessionId,
        endpoint,
        idempotencyKey: trimmedKey,
        payload,
      });

      if (idem.isDuplicate && idem.existingAttemptId !== null) {
        return requireAttempt(idem.existingAttemptId);
      }

      const quote = await quoteService.acceptQuote(input.quoteId, input.expected);
      const attempt = buildAttemptFromQuote(quote, idem.requestBodyDigest);

      await deps.attempts.create(attempt);
      await recordIdempotency(deps.idempotency, {
        sessionId: input.sessionId,
        endpoint,
        idempotencyKey: trimmedKey,
        requestBodyDigest: idem.requestBodyDigest,
        attemptId: attempt.attemptId,
        createdAt: attempt.createdAt,
      });

      return attempt;
    },

    /**
     * Drafts the canonical 4-op Testnet transaction and persists expectedTxHash BEFORE signing.
     */
    async draftAttemptTransaction(attemptId: string): Promise<StoredRecoveryAttempt> {
      return withAttemptLease(deps.leases, attemptId, async () => {
        const attempt = await requireAttempt(attemptId);
        const quote = await requireQuoteForAttempt(attempt);

        assertQuoteValidForUse(
          quote,
          {
            recipientPublicKey: attempt.recipientPublicKey,
            balanceId: attempt.balanceId,
            assetCode: attempt.asset.code,
            assetIssuer: attempt.asset.issuer,
          },
          { allowedStatuses: ["ACCEPTED"], now: getNow() },
        );

        const providerAccount = await deps.horizonClient.fetchAccount(quote.providerPublicKey);
        if (providerAccount === null) {
          throw new CoreOrchestrationError(
            "PROVIDER_UNAVAILABLE",
            "Provider account does not exist on Stellar Testnet.",
            { httpStatus: 503, retryable: true },
          );
        }

        const built = buildCanonicalRecoveryTransaction(
          buildRecoveryTxParamsFromQuote(quote, providerAccount.sequence),
        );

        const updated = carryXdr(
          transitionRecoveryAttempt(attempt, {
            to: "DRAFTED",
            reason: "Canonical 4-operation recovery transaction drafted.",
            actor: "SYSTEM",
            timestamp: nowIso(),
            txBodyHash: built.txHashHex,
            expectedTxHash: built.txHashHex,
          }),
          attempt,
          { draftTxXdr: built.xdr },
        );

        await deps.attempts.save(updated);
        return updated;
      });
    },

    /**
     * Verifies and records the recipient-signed transaction XDR.
     */
    async submitRecipientSignature(
      attemptId: string,
      recipientSignedTxXdr: string,
      networkPassphrase: string,
    ): Promise<StoredRecoveryAttempt> {
      return withAttemptLease(deps.leases, attemptId, async () => {
        const attempt = await requireAttempt(attemptId);
        const quote = await requireQuoteForAttempt(attempt);

        if (!attempt.expectedTxHash) {
          throw new CoreOrchestrationError(
            "TX_HASH_MISSING",
            "Attempt must be drafted before accepting recipient signature.",
            { httpStatus: 409 },
          );
        }

        assertQuoteValidForUse(
          quote,
          {
            recipientPublicKey: attempt.recipientPublicKey,
            balanceId: attempt.balanceId,
            assetCode: attempt.asset.code,
            assetIssuer: attempt.asset.issuer,
          },
          { allowedStatuses: ["ACCEPTED"], now: getNow() },
        );

        verifyRecipientSignedTransaction({
          recipientSignedTxXdr,
          expectedTxHash: attempt.expectedTxHash,
          quote,
          networkPassphrase,
        });

        const updated = carryXdr(
          transitionRecoveryAttempt(attempt, {
            to: "RECIPIENT_SIGNED",
            reason: "Recipient signature cryptographically verified against drafted body hash.",
            actor: "RECIPIENT",
            timestamp: nowIso(),
          }),
          attempt,
          { recipientSignedTxXdr },
        );

        await deps.attempts.save(updated);
        return updated;
      });
    },

    /**
     * Coordinates isolated server-side provider co-signing and verifies both signatures.
     */
    async applyProviderSignature(attemptId: string): Promise<StoredRecoveryAttempt> {
      requireOperationalCapability("PROVIDER_SIGNING");
      return withAttemptLease(deps.leases, attemptId, async () => {
        const attempt = await requireAttempt(attemptId);
        const quote = await requireQuoteForAttempt(attempt);

        if (!attempt.recipientSignedTxXdr || !attempt.expectedTxHash) {
          throw new CoreOrchestrationError(
            "INVALID_REQUEST",
            "Attempt must have a verified recipient signature before provider co-signing.",
            { httpStatus: 409 },
          );
        }

        assertQuoteValidForUse(
          quote,
          {
            recipientPublicKey: attempt.recipientPublicKey,
            balanceId: attempt.balanceId,
            assetCode: attempt.asset.code,
            assetIssuer: attempt.asset.issuer,
          },
          { allowedStatuses: ["ACCEPTED"], now: getNow() },
        );

        if (deps.preSignRecheck) {
          try {
            await deps.preSignRecheck({ attempt, quote });
          } catch (err) {
            const code =
              err instanceof CoreOrchestrationError ? err.code : "PROVIDER_RECHECK_FAILED";
            const msg = err instanceof Error ? err.message : "Pre-sign ledger recheck failed.";
            const rejected = carryXdr(
              transitionRecoveryAttempt(attempt, {
                to: "REJECTED",
                reason: msg,
                actor: "PROVIDER",
                timestamp: nowIso(),
                lastErrorCode: code,
              }),
              attempt,
            );
            await deps.attempts.save(rejected);
            await deps.onReservationReleased?.(quote.quoteId, `PRE_SIGN_REJECTED:${code}`);
            await deps.onAuditEvent?.({
              actorType: "PROVIDER",
              action: "PRE_SIGN_RECHECK_REJECTED",
              resourceType: "ATTEMPT",
              resourceId: attempt.attemptId,
              safeMetadata: { code, quoteId: quote.quoteId },
            });
            throw err;
          }
        }

        let dualSigned;
        try {
          dualSigned = await coordinateProviderCoSign({
            recipientSignedTxXdr: attempt.recipientSignedTxXdr,
            expectedTxHash: attempt.expectedTxHash,
            quote,
            providerSigner: deps.providerSigner,
          });
        } catch (err) {
          const code = err instanceof CoreOrchestrationError ? err.code : "SIGNING_FAILED";
          await deps.onAuditEvent?.({
            actorType: "PROVIDER",
            action: "PROVIDER_SIGN_FAILED",
            resourceType: "ATTEMPT",
            resourceId: attempt.attemptId,
            safeMetadata: { code, quoteId: quote.quoteId },
          });
          throw err;
        }

        const updated = carryXdr(
          transitionRecoveryAttempt(attempt, {
            to: "PROVIDER_SIGNED",
            reason: "Provider co-signed and both signatures verified on unchanged body hash.",
            actor: "PROVIDER",
            timestamp: nowIso(),
          }),
          attempt,
          { signedTxXdr: dualSigned.signedTxXdr },
        );

        await deps.attempts.save(updated);
        return updated;
      });
    },

    /**
     * Broadcasts the dual-signed transaction ONCE.
     * - Expected tx hash is already persisted before broadcast.
     * - Refuses blind resubmission when already SUBMITTED or UNKNOWN.
     * - Transitions timeouts to UNKNOWN for hash-first reconciliation.
     */
    async submitAttempt(attemptId: string): Promise<{
      readonly attempt: StoredRecoveryAttempt;
      readonly receipt: RecoveryReceipt | null;
    }> {
      return withAttemptLease(deps.leases, attemptId, async () => {
        const attempt = await requireAttempt(attemptId);
        const quote = await requireQuoteForAttempt(attempt);

        if (mustReconcileBeforeRetry(attempt.status)) {
          requireOperationalCapability("RECONCILIATION");
          const reconciled = await reconcileAttemptByHash({
            attempt,
            quote,
            submitter: deps.submitter,
            attempts: deps.attempts,
            receipts: deps.receipts,
            now: nowIso(),
          });
          if (reconciled.attempt.status === "CONFIRMED") {
            await deps.onReservationConsumed?.(quote.quoteId);
          } else if (reconciled.attempt.status === "UNKNOWN" && reconciled.attempt.expectedTxHash) {
            await deps.onEnqueueReconciliation?.(
              reconciled.attempt.attemptId,
              reconciled.attempt.expectedTxHash,
            );
          }
          return reconciled;
        }

        if (!attempt.signedTxXdr || !attempt.expectedTxHash) {
          throw new CoreOrchestrationError(
            "INVALID_REQUEST",
            "Attempt must be PROVIDER_SIGNED before submission.",
            { httpStatus: 409 },
          );
        }

        requireOperationalCapability("SUBMISSION");

        // Persist SUBMITTED status with expectedTxHash before broadcast.
        const submitting = carryXdr(
          transitionRecoveryAttempt(attempt, {
            to: "SUBMITTED",
            reason: "Broadcast initiated for dual-signed recovery transaction.",
            actor: "SYSTEM",
            timestamp: nowIso(),
            expectedTxHash: attempt.expectedTxHash,
          }),
          attempt,
        );
        await deps.attempts.save(submitting);

        const outcome = await deps.submitter.submitTransaction(attempt.signedTxXdr);

        if (outcome.outcome === "TIMEOUT") {
          const unknown = carryXdr(
            transitionRecoveryAttempt(submitting, {
              to: "UNKNOWN",
              reason:
                outcome.errorMessage ??
                "Submission timed out; reconcile by expected transaction hash before retry.",
              actor: "SYSTEM",
              timestamp: nowIso(),
              lastErrorCode: "SUBMISSION_TIMEOUT",
            }),
            submitting,
          );
          await deps.attempts.save(unknown);
          if (unknown.expectedTxHash) {
            await deps.onEnqueueReconciliation?.(unknown.attemptId, unknown.expectedTxHash);
          }
          return { attempt: unknown, receipt: null };
        }

        if (outcome.outcome === "REJECTED") {
          const failed = carryXdr(
            transitionRecoveryAttempt(submitting, {
              to: "FAILED",
              reason: outcome.errorMessage ?? "Transaction rejected by Stellar Testnet Horizon.",
              actor: "SYSTEM",
              timestamp: nowIso(),
              lastErrorCode: "HORIZON_TX_REJECTED",
            }),
            submitting,
          );
          await deps.attempts.save(failed);
          await deps.onReservationReleased?.(quote.quoteId, "HORIZON_TX_REJECTED");
          return { attempt: failed, receipt: null };
        }

        // Never declare CONFIRMED from submit response alone — always reconcile against ledger.
        const reconciled = await reconcileAttemptByHash({
          attempt: submitting,
          quote,
          submitter: deps.submitter,
          attempts: deps.attempts,
          receipts: deps.receipts,
          now: nowIso(),
        });
        if (reconciled.attempt.status === "CONFIRMED") {
          await deps.onReservationConsumed?.(quote.quoteId);
        } else if (reconciled.attempt.status === "UNKNOWN" && reconciled.attempt.expectedTxHash) {
          await deps.onEnqueueReconciliation?.(
            reconciled.attempt.attemptId,
            reconciled.attempt.expectedTxHash,
          );
        }
        return reconciled;
      });
    },

    async reconcileAttempt(attemptId: string): Promise<{
      readonly attempt: StoredRecoveryAttempt;
      readonly receipt: RecoveryReceipt | null;
    }> {
      requireOperationalCapability("RECONCILIATION");
      return withAttemptLease(deps.leases, attemptId, async () => {
        const attempt = await requireAttempt(attemptId);
        const quote = await requireQuoteForAttempt(attempt);
        const reconciled = await reconcileAttemptByHash({
          attempt,
          quote,
          submitter: deps.submitter,
          attempts: deps.attempts,
          receipts: deps.receipts,
          now: nowIso(),
        });
        if (reconciled.attempt.status === "CONFIRMED") {
          await deps.onReservationConsumed?.(quote.quoteId);
        } else if (reconciled.attempt.status === "UNKNOWN" && reconciled.attempt.expectedTxHash) {
          await deps.onEnqueueReconciliation?.(
            reconciled.attempt.attemptId,
            reconciled.attempt.expectedTxHash,
          );
        }
        return reconciled;
      });
    },

    async cancelAttempt(attemptId: string, reason = "Cancelled by recipient.") {
      return withAttemptLease(deps.leases, attemptId, async () => {
        const attempt = await requireAttempt(attemptId);
        const cancelled = carryXdr(
          transitionRecoveryAttempt(attempt, {
            to: "CANCELLED",
            reason,
            actor: "RECIPIENT",
            timestamp: nowIso(),
          }),
          attempt,
        );
        await deps.attempts.save(cancelled);
        if (attempt.quoteId) {
          await deps.quotes.updateStatus(attempt.quoteId, "CANCELLED");
          await deps.onReservationReleased?.(attempt.quoteId, "ATTEMPT_CANCELLED");
        }
        return cancelled;
      });
    },
  };
}

export type RecoveryOrchestrator = ReturnType<typeof createRecoveryOrchestrator>;

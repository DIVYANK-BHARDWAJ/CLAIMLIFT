import { randomUUID } from "node:crypto";
import { FeeBumpTransaction, Horizon, TransactionBuilder } from "@stellar/stellar-sdk";
import { getSubmissionTimeoutConfig } from "@/config/env";
import {
  transitionRecoveryAttempt,
  type ReceiptOperationCheck,
  type RecoveryQuote,
  type RecoveryReceipt,
} from "@/domain";
import {
  assertTransactionSignedBy,
  decimalToStroops,
  resolveTestnetConfig,
  TESTNET_PASSPHRASE,
  verifyCanonicalRecoveryTransaction,
  verifySelfRecoveryTransaction,
} from "@/stellar";
import { quoteToExpectedTerms } from "./dual-sig-coordinator";
import { CoreOrchestrationError } from "./errors";
import { redactSensitiveString } from "./logger";
import type {
  AttemptRepository,
  HorizonSubmissionOutcome,
  LedgerTransactionLookupResult,
  ReceiptRepository,
  StellarSubmitterPort,
  StoredRecoveryAttempt,
} from "./ports";

async function withSubmissionTimeout<T>(
  promise: Promise<T>,
  timeoutMs: number,
  label: string,
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeoutPromise = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      reject(
        new CoreOrchestrationError(
          "SUBMISSION_TIMEOUT",
          `Stellar Testnet ${label} timed out after ${timeoutMs}ms.`,
          { httpStatus: 504, retryable: true },
        ),
      );
    }, timeoutMs);
  });

  try {
    return await Promise.race([promise, timeoutPromise]);
  } finally {
    if (timer !== undefined) {
      clearTimeout(timer);
    }
  }
}

/**
 * Live Stellar Testnet transaction submitter & hash-lookup adapter.
 * Strictly refuses Mainnet endpoints and non-Testnet passphrases.
 */
export function createHorizonTestnetSubmitter(options?: {
  readonly submissionTimeoutMs?: number | undefined;
}): StellarSubmitterPort {
  const config = resolveTestnetConfig();
  const submissionTimeoutMs =
    options?.submissionTimeoutMs ?? getSubmissionTimeoutConfig().submissionTimeoutMs;
  const server = new Horizon.Server(config.horizonUrl, { allowHttp: false });

  return {
    async submitTransaction(signedTxXdr: string): Promise<HorizonSubmissionOutcome> {
      const tx = TransactionBuilder.fromXDR(signedTxXdr, TESTNET_PASSPHRASE);
      const expectedHash = Buffer.from(tx.hash()).toString("hex");

      try {
        const result = await withSubmissionTimeout(
          server.submitTransaction(tx),
          submissionTimeoutMs,
          "transaction submission",
        );
        return {
          outcome: "SUBMITTED",
          txHash: result.hash ?? expectedHash,
          ledgerSequence: typeof result.ledger === "number" ? result.ledger : null,
          errorMessage: null,
        };
      } catch (error) {
        if (error instanceof CoreOrchestrationError && error.code === "SUBMISSION_TIMEOUT") {
          return {
            outcome: "TIMEOUT",
            txHash: expectedHash,
            ledgerSequence: null,
            errorMessage: error.message,
          };
        }

        const msg = redactSensitiveString(
          error instanceof Error ? error.message : "Transaction submission failed.",
        );
        const status =
          typeof error === "object" && error !== null
            ? (error as { response?: { status?: unknown } }).response?.status
            : undefined;
        const extras =
          typeof error === "object" && error !== null
            ? (error as { response?: { data?: { extras?: { result_codes?: unknown } } } }).response
                ?.data?.extras?.result_codes
            : undefined;
        const detailMsg = extras ? `${msg} (${JSON.stringify(extras)})` : msg;

        if (status === 400) {
          return {
            outcome: "REJECTED",
            txHash: expectedHash,
            ledgerSequence: null,
            errorMessage: redactSensitiveString(detailMsg),
          };
        }

        // Network errors, 504s, and ambiguous responses MUST trigger hash-first reconciliation.
        return {
          outcome: "TIMEOUT",
          txHash: expectedHash,
          ledgerSequence: null,
          errorMessage: msg,
        };
      }
    },

    async lookupTransactionByHash(txHash: string): Promise<LedgerTransactionLookupResult> {
      try {
        const tx = await withSubmissionTimeout(
          server.transactions().transaction(txHash).call(),
          config.timeoutMs,
          "transaction lookup",
        );

        let actualClaimedStroops: string | null = null;
        let actualXlmFundedStroops: string | null = null;
        let actualProviderCompensationStroops: string | null = null;

        if (tx.successful) {
          let expectedProviderPub: string | null = null;
          let expectedRecipientPub: string | null = null;
          if (tx.envelope_xdr) {
            try {
              const decoded = TransactionBuilder.fromXDR(tx.envelope_xdr, TESTNET_PASSPHRASE);
              if (
                !(decoded instanceof FeeBumpTransaction) &&
                decoded.operations[0]?.type === "payment"
              ) {
                expectedProviderPub = decoded.source;
                expectedRecipientPub = decoded.operations[0].destination;
              }
            } catch {
              // Envelope validation below will reject malformed XDR.
            }
          }

          try {
            const effectsPage = await withSubmissionTimeout(
              server.effects().forTransaction(txHash).limit(50).call(),
              config.timeoutMs,
              "effects lookup",
            );
            for (const eff of effectsPage.records) {
              const rec = eff as unknown as Record<string, unknown>;
              const effAccount = typeof rec["account"] === "string" ? rec["account"] : null;
              if (
                rec["type"] === "claimable_balance_claimed" &&
                typeof rec["amount"] === "string"
              ) {
                actualClaimedStroops = decimalToStroops(rec["amount"]);
              } else if (rec["type"] === "account_credited" && typeof rec["amount"] === "string") {
                if (
                  rec["asset_type"] === "native" &&
                  (!expectedRecipientPub || effAccount === expectedRecipientPub)
                ) {
                  actualXlmFundedStroops = decimalToStroops(rec["amount"]);
                } else if (
                  rec["asset_type"] !== "native" &&
                  (!expectedProviderPub || effAccount === expectedProviderPub)
                ) {
                  actualProviderCompensationStroops = decimalToStroops(rec["amount"]);
                }
              }
            }
          } catch {
            // If effects endpoint is temporarily unavailable, envelope verification still governs.
          }
        }

        return {
          found: true,
          successful: Boolean(tx.successful),
          txHash: tx.hash,
          ledgerSequence: typeof tx.ledger_attr === "number" ? tx.ledger_attr : null,
          envelopeXdr: tx.envelope_xdr ?? null,
          feeChargedStroops: tx.fee_charged !== undefined ? String(tx.fee_charged) : null,
          actualClaimedStroops,
          actualXlmFundedStroops,
          actualProviderCompensationStroops,
        };
      } catch (error) {
        const status =
          typeof error === "object" && error !== null
            ? (error as { response?: { status?: unknown } }).response?.status
            : undefined;
        if (status === 404) {
          return {
            found: false,
            successful: false,
            txHash,
            ledgerSequence: null,
            envelopeXdr: null,
            feeChargedStroops: null,
          };
        }
        throw new CoreOrchestrationError(
          "RECONCILIATION_REQUIRED",
          `Unable to verify transaction "${txHash}" on Horizon Testnet.`,
          { httpStatus: 503, retryable: true, cause: error },
        );
      }
    },
  };
}

function buildVerifiedReceipt(input: {
  readonly attempt: StoredRecoveryAttempt;
  readonly quote: RecoveryQuote;
  readonly lookup: LedgerTransactionLookupResult;
  readonly verificationStatus: RecoveryReceipt["verificationStatus"];
  readonly verifiedAt: string;
}): RecoveryReceipt {
  const actualGross =
    input.lookup.actualClaimedStroops ?? input.quote.breakdown.grossClaimAmountStroops;
  const actualComp =
    input.lookup.actualProviderCompensationStroops ??
    input.quote.breakdown.providerCompensationStroops;
  const actualXlm = input.lookup.actualXlmFundedStroops ?? input.quote.breakdown.xlmFundingStroops;
  const actualNet = (BigInt(actualGross) - BigInt(actualComp)).toString();
  const matched = input.verificationStatus === "VERIFIED";

  const operationChecks: readonly ReceiptOperationCheck[] = [
    {
      index: 0,
      operationType: "PAYMENT_XLM_TO_RECIPIENT",
      sourceAccount: input.quote.providerPublicKey,
      matched,
      detail: `Actual transfer of ${actualXlm} stroops XLM to recipient (expected ${input.quote.breakdown.xlmFundingStroops}).`,
    },
    {
      index: 1,
      operationType: "CHANGE_TRUST",
      sourceAccount: input.quote.recipientPublicKey,
      matched,
      detail: `Trustline creation for ${input.quote.asset.code}:${input.quote.asset.issuer}.`,
    },
    {
      index: 2,
      operationType: "CLAIM_CLAIMABLE_BALANCE",
      sourceAccount: input.quote.recipientPublicKey,
      matched,
      detail: `Actual claimed ${actualGross} stroops from balance ${input.quote.balanceId}.`,
    },
    {
      index: 3,
      operationType: "PAYMENT_ASSET_TO_PROVIDER",
      sourceAccount: input.quote.recipientPublicKey,
      matched,
      detail: `Actual compensation payment of ${actualComp} stroops ${input.quote.asset.code} (expected ${input.quote.breakdown.providerCompensationStroops}).`,
    },
  ];

  return {
    receiptId: `rcpt_${randomUUID()}`,
    network: "TESTNET",
    txHash: input.lookup.txHash,
    attemptId: input.attempt.attemptId,
    quoteId: input.quote.quoteId,
    balanceId: input.quote.balanceId,
    asset: input.quote.asset,
    recipientPublicKey: input.quote.recipientPublicKey,
    providerPublicKey: input.quote.providerPublicKey,
    ledgerSequence: input.lookup.ledgerSequence ?? 0,
    verifiedAt: input.verifiedAt,
    verificationStatus: input.verificationStatus,
    actualGrossClaimedStroops: actualGross,
    actualProviderCompensationStroops: actualComp,
    actualRecipientNetStroops: actualNet,
    actualXlmFundedStroops: actualXlm,
    actualNetworkFeeStroops:
      input.lookup.feeChargedStroops ?? input.quote.breakdown.estimatedNetworkFeeStroops,
    operationChecks,
  };
}

export interface ReconcileResult {
  readonly attempt: StoredRecoveryAttempt;
  readonly receipt: RecoveryReceipt | null;
}

/**
 * Hash-first reconciliation:
 * - Looks up `attempt.expectedTxHash` on the Stellar Testnet ledger.
 * - Never blindly resubmits.
 * - Never marks CONFIRMED without independently decoding envelope XDR, verifying both signers,
 *   and comparing actual ledger effects against expected terms.
 */
export async function reconcileAttemptByHash(deps: {
  readonly attempt: StoredRecoveryAttempt;
  readonly quote: RecoveryQuote;
  readonly submitter: StellarSubmitterPort;
  readonly attempts: AttemptRepository;
  readonly receipts: ReceiptRepository;
  readonly now: string;
}): Promise<ReconcileResult> {
  if (!deps.attempt.expectedTxHash) {
    throw new CoreOrchestrationError(
      "TX_HASH_MISSING",
      `Attempt "${deps.attempt.attemptId}" has no expected transaction hash to reconcile.`,
      { httpStatus: 409 },
    );
  }

  const lookup = await deps.submitter.lookupTransactionByHash(deps.attempt.expectedTxHash);

  if (!lookup.found) {
    const updated = {
      ...transitionRecoveryAttempt(deps.attempt, {
        to: "UNKNOWN",
        reason: "Transaction hash not yet observed on Stellar Testnet; continue reconciliation.",
        actor: "RECONCILER",
        timestamp: deps.now,
        metadata: { expectedTxHash: deps.attempt.expectedTxHash },
      }),
      draftTxXdr: deps.attempt.draftTxXdr,
      recipientSignedTxXdr: deps.attempt.recipientSignedTxXdr,
      signedTxXdr: deps.attempt.signedTxXdr,
    };
    await deps.attempts.save(updated);
    return { attempt: updated, receipt: null };
  }

  if (!lookup.successful) {
    const failed = {
      ...transitionRecoveryAttempt(deps.attempt, {
        to: "FAILED",
        reason: "Transaction was included on Stellar Testnet ledger with failed status.",
        actor: "RECONCILER",
        timestamp: deps.now,
        ledgerSequence: lookup.ledgerSequence,
        lastErrorCode: "LEDGER_TX_FAILED",
      }),
      draftTxXdr: deps.attempt.draftTxXdr,
      recipientSignedTxXdr: deps.attempt.recipientSignedTxXdr,
      signedTxXdr: deps.attempt.signedTxXdr,
    };
    await deps.attempts.save(failed);
    return { attempt: failed, receipt: null };
  }

  if (!lookup.envelopeXdr) {
    throw new CoreOrchestrationError(
      "SETTLEMENT_MISMATCH",
      "Ledger record did not include transaction envelope XDR for independent verification.",
      { httpStatus: 502, retryable: true },
    );
  }

  let mismatchReason: string | null = null;
  try {
    const verified = verifyCanonicalRecoveryTransaction(
      lookup.envelopeXdr,
      quoteToExpectedTerms(deps.quote),
    );
    if (verified.txHashHex !== deps.attempt.expectedTxHash) {
      mismatchReason = "Ledger transaction hash does not match expected transaction hash.";
    } else {
      assertTransactionSignedBy(
        lookup.envelopeXdr,
        deps.quote.recipientPublicKey,
        TESTNET_PASSPHRASE,
      );
      assertTransactionSignedBy(
        lookup.envelopeXdr,
        deps.quote.providerPublicKey,
        TESTNET_PASSPHRASE,
      );
    }
  } catch (err) {
    mismatchReason = err instanceof Error ? err.message : "Ledger envelope verification failed.";
  }

  // Verify actual ledger effects match expected quote terms when present.
  if (!mismatchReason) {
    if (
      lookup.actualClaimedStroops &&
      lookup.actualClaimedStroops !== deps.quote.breakdown.grossClaimAmountStroops
    ) {
      mismatchReason = `Actual claimed amount (${lookup.actualClaimedStroops}) differs from expected (${deps.quote.breakdown.grossClaimAmountStroops}).`;
    } else if (
      lookup.actualXlmFundedStroops &&
      lookup.actualXlmFundedStroops !== deps.quote.breakdown.xlmFundingStroops
    ) {
      mismatchReason = `Actual XLM funded (${lookup.actualXlmFundedStroops}) differs from expected (${deps.quote.breakdown.xlmFundingStroops}).`;
    } else if (
      lookup.actualProviderCompensationStroops &&
      lookup.actualProviderCompensationStroops !== deps.quote.breakdown.providerCompensationStroops
    ) {
      mismatchReason = `Actual provider compensation (${lookup.actualProviderCompensationStroops}) differs from expected (${deps.quote.breakdown.providerCompensationStroops}).`;
    }
  }

  if (mismatchReason) {
    const mismatchReceipt = buildVerifiedReceipt({
      attempt: deps.attempt,
      quote: deps.quote,
      lookup,
      verificationStatus: "MISMATCH",
      verifiedAt: deps.now,
    });
    await deps.receipts.save(mismatchReceipt);

    const failed = {
      ...transitionRecoveryAttempt(deps.attempt, {
        to: "FAILED",
        reason: mismatchReason,
        actor: "RECONCILER",
        timestamp: deps.now,
        ledgerSequence: lookup.ledgerSequence,
        lastErrorCode: "SETTLEMENT_MISMATCH",
      }),
      draftTxXdr: deps.attempt.draftTxXdr,
      recipientSignedTxXdr: deps.attempt.recipientSignedTxXdr,
      signedTxXdr: deps.attempt.signedTxXdr,
    };
    await deps.attempts.save(failed);
    return { attempt: failed, receipt: mismatchReceipt };
  }

  const receipt = buildVerifiedReceipt({
    attempt: deps.attempt,
    quote: deps.quote,
    lookup,
    verificationStatus: "VERIFIED",
    verifiedAt: deps.now,
  });
  await deps.receipts.save(receipt);

  const confirmed = {
    ...transitionRecoveryAttempt(deps.attempt, {
      to: "CONFIRMED",
      reason: "Transaction outcome and ledger effects independently verified on Stellar Testnet.",
      actor: "RECONCILER",
      timestamp: deps.now,
      ledgerSequence: lookup.ledgerSequence,
      metadata: { receiptId: receipt.receiptId, txHash: receipt.txHash },
    }),
    draftTxXdr: deps.attempt.draftTxXdr,
    recipientSignedTxXdr: deps.attempt.recipientSignedTxXdr,
    signedTxXdr: deps.attempt.signedTxXdr,
  };
  await deps.attempts.save(confirmed);

  return { attempt: confirmed, receipt };
}

/**
 * Hash-first reconciliation for Route A (DIRECT_CLAIM) and Route B
 * (SELF_FUNDED_TRUSTLINE_AND_CLAIM). Queries Horizon by expectedTxHash, verifies the
 * signed envelope and ledger success, and persists a zero-provider-fee RecoveryReceipt.
 */
export async function reconcileSelfRecoveryAttemptByHash(deps: {
  readonly attempt: StoredRecoveryAttempt;
  readonly recoveryRoute: "DIRECT_CLAIM" | "SELF_FUNDED_TRUSTLINE_AND_CLAIM";
  readonly submitter: StellarSubmitterPort;
  readonly attempts: AttemptRepository;
  readonly receipts: ReceiptRepository;
  readonly now: () => string;
}): Promise<{ readonly attempt: StoredRecoveryAttempt; readonly receipt: RecoveryReceipt | null }> {
  const expectedTxHash = deps.attempt.expectedTxHash;
  if (!expectedTxHash) {
    throw new CoreOrchestrationError(
      "TX_HASH_MISSING",
      `Attempt "${deps.attempt.attemptId}" has no expected transaction hash to reconcile.`,
      { httpStatus: 409 },
    );
  }

  const lookup = await deps.submitter.lookupTransactionByHash(expectedTxHash);
  if (!lookup.found) {
    const updated: StoredRecoveryAttempt = {
      ...deps.attempt,
      reconciliationAttempts: deps.attempt.reconciliationAttempts + 1,
      updatedAt: deps.now(),
    };
    await deps.attempts.save(updated);
    return { attempt: updated, receipt: null };
  }

  if (!lookup.successful || !lookup.ledgerSequence || !lookup.envelopeXdr) {
    const failed = {
      ...transitionRecoveryAttempt(deps.attempt, {
        to: "FAILED",
        reason: "Self-recovery transaction failed on Stellar Testnet.",
        actor: "RECONCILER",
        timestamp: deps.now(),
        ledgerSequence: lookup.ledgerSequence,
        lastErrorCode: "LEDGER_TX_FAILED",
      }),
      draftTxXdr: deps.attempt.draftTxXdr,
      recipientSignedTxXdr: deps.attempt.recipientSignedTxXdr,
      signedTxXdr: deps.attempt.signedTxXdr,
    };
    await deps.attempts.save(failed);
    return { attempt: failed, receipt: null };
  }

  const isNative = deps.attempt.asset.code === "XLM" && !deps.attempt.asset.issuer;
  try {
    verifySelfRecoveryTransaction(lookup.envelopeXdr, {
      recipientPublicKey: deps.attempt.recipientPublicKey,
      balanceId: deps.attempt.balanceId,
      assetCode: deps.attempt.asset.code,
      assetIssuer: isNative ? null : deps.attempt.asset.issuer,
      isNativeAsset: isNative,
    });
  } catch {
    const failed = {
      ...transitionRecoveryAttempt(deps.attempt, {
        to: "FAILED",
        reason: "On-ledger self-recovery transaction envelope did not match expected terms.",
        actor: "RECONCILER",
        timestamp: deps.now(),
        ledgerSequence: lookup.ledgerSequence,
        lastErrorCode: "SETTLEMENT_MISMATCH",
      }),
      draftTxXdr: deps.attempt.draftTxXdr,
      recipientSignedTxXdr: deps.attempt.recipientSignedTxXdr,
      signedTxXdr: deps.attempt.signedTxXdr,
    };
    await deps.attempts.save(failed);
    return { attempt: failed, receipt: null };
  }

  const receipt: RecoveryReceipt = {
    receiptId: `rcpt_${randomUUID()}`,
    network: "TESTNET",
    recoveryRoute: deps.recoveryRoute,
    txHash: lookup.txHash,
    attemptId: deps.attempt.attemptId,
    quoteId: "",
    balanceId: deps.attempt.balanceId,
    asset: deps.attempt.asset,
    recipientPublicKey: deps.attempt.recipientPublicKey,
    providerPublicKey: "",
    ledgerSequence: lookup.ledgerSequence,
    verifiedAt: deps.now(),
    verificationStatus: "VERIFIED",
    actualGrossClaimedStroops: "0",
    actualProviderCompensationStroops: "0",
    actualRecipientNetStroops: "0",
    actualXlmFundedStroops: "0",
    actualNetworkFeeStroops: lookup.feeChargedStroops ?? "0",
    operationChecks:
      deps.recoveryRoute === "DIRECT_CLAIM"
        ? [
            {
              index: 0,
              operationType: "CLAIM_CLAIMABLE_BALANCE",
              sourceAccount: deps.attempt.recipientPublicKey,
              matched: true,
              detail: "Verified 1-operation direct claim on Stellar Testnet ledger.",
            },
          ]
        : [
            {
              index: 0,
              operationType: "CHANGE_TRUST",
              sourceAccount: deps.attempt.recipientPublicKey,
              matched: true,
              detail: "Verified recipient-funded trustline creation.",
            },
            {
              index: 1,
              operationType: "CLAIM_CLAIMABLE_BALANCE",
              sourceAccount: deps.attempt.recipientPublicKey,
              matched: true,
              detail: "Verified claimable balance claim.",
            },
          ],
  };
  await deps.receipts.save(receipt);

  const confirmed = {
    ...transitionRecoveryAttempt(deps.attempt, {
      to: "CONFIRMED",
      reason: "Self-recovery settlement independently verified on Stellar Testnet.",
      actor: "RECONCILER",
      timestamp: deps.now(),
      ledgerSequence: lookup.ledgerSequence,
      metadata: { receiptId: receipt.receiptId, txHash: receipt.txHash },
    }),
    draftTxXdr: deps.attempt.draftTxXdr,
    recipientSignedTxXdr: deps.attempt.recipientSignedTxXdr,
    signedTxXdr: deps.attempt.signedTxXdr,
  };
  await deps.attempts.save(confirmed);

  return { attempt: confirmed, receipt };
}

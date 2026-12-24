import { randomUUID } from "node:crypto";
import { Horizon, TransactionBuilder } from "@stellar/stellar-sdk";
import {
  transitionRecoveryAttempt,
  type ReceiptOperationCheck,
  type RecoveryQuote,
  type RecoveryReceipt,
} from "@/domain";
import {
  resolveTestnetConfig,
  TESTNET_PASSPHRASE,
  verifyCanonicalRecoveryTransaction,
} from "@/stellar";
import { quoteToExpectedTerms } from "./dual-sig-coordinator";
import { CoreOrchestrationError } from "./errors";
import type {
  AttemptRepository,
  HorizonSubmissionOutcome,
  LedgerTransactionLookupResult,
  ReceiptRepository,
  StellarSubmitterPort,
  StoredRecoveryAttempt,
} from "./ports";

/**
 * Live Stellar Testnet transaction submitter & hash-lookup adapter.
 * Strictly refuses Mainnet endpoints and non-Testnet passphrases.
 */
export function createHorizonTestnetSubmitter(): StellarSubmitterPort {
  const config = resolveTestnetConfig();
  const server = new Horizon.Server(config.horizonUrl, { allowHttp: false });

  return {
    async submitTransaction(signedTxXdr: string): Promise<HorizonSubmissionOutcome> {
      const tx = TransactionBuilder.fromXDR(signedTxXdr, TESTNET_PASSPHRASE);
      const expectedHash = Buffer.from(tx.hash()).toString("hex");

      try {
        const result = await server.submitTransaction(tx);
        return {
          outcome: "SUBMITTED",
          txHash: result.hash ?? expectedHash,
          ledgerSequence: typeof result.ledger === "number" ? result.ledger : null,
          errorMessage: null,
        };
      } catch (error) {
        const msg = error instanceof Error ? error.message : "Transaction submission failed.";
        const status =
          typeof error === "object" && error !== null
            ? (error as { response?: { status?: unknown } }).response?.status
            : undefined;

        if (status === 400) {
          return {
            outcome: "REJECTED",
            txHash: expectedHash,
            ledgerSequence: null,
            errorMessage: msg,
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
        const tx = await server.transactions().transaction(txHash).call();
        return {
          found: true,
          successful: Boolean(tx.successful),
          txHash: tx.hash,
          ledgerSequence: typeof tx.ledger_attr === "number" ? tx.ledger_attr : null,
          envelopeXdr: tx.envelope_xdr ?? null,
          feeChargedStroops: tx.fee_charged !== undefined ? String(tx.fee_charged) : null,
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
  readonly verifiedAt: string;
}): RecoveryReceipt {
  const operationChecks: readonly ReceiptOperationCheck[] = [
    {
      index: 0,
      operationType: "PAYMENT_XLM_TO_RECIPIENT",
      sourceAccount: input.quote.providerPublicKey,
      matched: true,
      detail: `Verified outright transfer of ${input.quote.breakdown.xlmFundingStroops} stroops XLM to recipient.`,
    },
    {
      index: 1,
      operationType: "CHANGE_TRUST",
      sourceAccount: input.quote.recipientPublicKey,
      matched: true,
      detail: `Verified trustline creation for ${input.quote.asset.code}:${input.quote.asset.issuer}.`,
    },
    {
      index: 2,
      operationType: "CLAIM_CLAIMABLE_BALANCE",
      sourceAccount: input.quote.recipientPublicKey,
      matched: true,
      detail: `Verified claim of balance ${input.quote.balanceId}.`,
    },
    {
      index: 3,
      operationType: "PAYMENT_ASSET_TO_PROVIDER",
      sourceAccount: input.quote.recipientPublicKey,
      matched: true,
      detail: `Verified compensation payment of ${input.quote.breakdown.providerCompensationStroops} stroops ${input.quote.asset.code}.`,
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
    verificationStatus: "VERIFIED",
    actualGrossClaimedStroops: input.quote.breakdown.grossClaimAmountStroops,
    actualProviderCompensationStroops: input.quote.breakdown.providerCompensationStroops,
    actualRecipientNetStroops: input.quote.breakdown.expectedNetAssetAmountStroops,
    actualXlmFundedStroops: input.quote.breakdown.xlmFundingStroops,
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
 * - Never marks CONFIRMED without independently decoding and verifying ledger effects.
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

  const verified = verifyCanonicalRecoveryTransaction(
    lookup.envelopeXdr,
    quoteToExpectedTerms(deps.quote),
  );
  if (verified.txHashHex !== deps.attempt.expectedTxHash) {
    throw new CoreOrchestrationError(
      "SETTLEMENT_MISMATCH",
      "Ledger transaction hash does not match the attempt's expected transaction hash.",
      { httpStatus: 409 },
    );
  }

  const receipt = buildVerifiedReceipt({
    attempt: deps.attempt,
    quote: deps.quote,
    lookup,
    verifiedAt: deps.now,
  });
  await deps.receipts.save(receipt);

  const confirmed = {
    ...transitionRecoveryAttempt(deps.attempt, {
      to: "CONFIRMED",
      reason: "Transaction outcome independently verified on Stellar Testnet ledger.",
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

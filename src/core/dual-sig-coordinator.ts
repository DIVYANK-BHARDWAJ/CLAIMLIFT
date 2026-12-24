import type { RecoveryQuote } from "@/domain";
import {
  assertTransactionSignedBy,
  TESTNET_PASSPHRASE,
  verifyCanonicalRecoveryTransaction,
  type ExpectedRecoveryTerms,
} from "@/stellar";
import { CoreOrchestrationError } from "./errors";
import type { ProviderSignerPort } from "./ports";

export function quoteToExpectedTerms(
  quote: RecoveryQuote,
  maxFeeStroops?: string,
): ExpectedRecoveryTerms {
  return {
    networkPassphrase: TESTNET_PASSPHRASE,
    providerPublicKey: quote.providerPublicKey,
    recipientPublicKey: quote.recipientPublicKey,
    balanceId: quote.balanceId,
    assetCode: quote.asset.code,
    assetIssuer: quote.asset.issuer,
    xlmFundingStroops: quote.breakdown.xlmFundingStroops,
    providerCompensationStroops: quote.breakdown.providerCompensationStroops,
    ...(maxFeeStroops !== undefined ? { maxFeeStroops } : {}),
  };
}

export interface VerifiedDualSignedResult {
  readonly signedTxXdr: string;
  readonly txHashHex: string;
  readonly verifiedSigners: readonly string[];
}

/**
 * Verifies the recipient-signed XDR matches the exact drafted transaction hash,
 * passes full 4-op canonical validation, and carries a valid recipient signature.
 */
export function verifyRecipientSignedTransaction(input: {
  readonly recipientSignedTxXdr: string;
  readonly expectedTxHash: string;
  readonly quote: RecoveryQuote;
  readonly networkPassphrase: string;
}): string {
  if (input.networkPassphrase !== TESTNET_PASSPHRASE) {
    throw new CoreOrchestrationError(
      "INVALID_REQUEST",
      "Only Stellar Testnet network passphrase is accepted for signing.",
      { httpStatus: 400 },
    );
  }

  const verified = verifyCanonicalRecoveryTransaction(
    input.recipientSignedTxXdr,
    quoteToExpectedTerms(input.quote),
  );

  if (verified.txHashHex !== input.expectedTxHash) {
    throw new CoreOrchestrationError(
      "TX_BODY_MISMATCH",
      "Recipient-signed transaction body hash does not match the drafted transaction.",
      { httpStatus: 400 },
    );
  }

  assertTransactionSignedBy(
    input.recipientSignedTxXdr,
    input.quote.recipientPublicKey,
    TESTNET_PASSPHRASE,
  );

  return verified.txHashHex;
}

/**
 * Coordinates provider co-signing over an already recipient-verified transaction:
 * 1. Re-verifies canonical 4-op body & recipient signature.
 * 2. Ensures signer public key matches quote.providerPublicKey.
 * 3. Calls isolated server-side ProviderSignerPort.
 * 4. Re-verifies tx hash is unchanged and BOTH signatures are cryptographically valid.
 */
export async function coordinateProviderCoSign(input: {
  readonly recipientSignedTxXdr: string;
  readonly expectedTxHash: string;
  readonly quote: RecoveryQuote;
  readonly providerSigner: ProviderSignerPort;
}): Promise<VerifiedDualSignedResult> {
  // Re-verify before passing to signer.
  verifyRecipientSignedTransaction({
    recipientSignedTxXdr: input.recipientSignedTxXdr,
    expectedTxHash: input.expectedTxHash,
    quote: input.quote,
    networkPassphrase: TESTNET_PASSPHRASE,
  });

  const signerPubKey = await input.providerSigner.getPublicKey();
  if (signerPubKey !== input.quote.providerPublicKey) {
    throw new CoreOrchestrationError(
      "QUOTE_MISMATCH",
      "Configured provider signer public key does not match the accepted quote provider.",
      { httpStatus: 409 },
    );
  }

  const dualSignedXdr = await input.providerSigner.signVerifiedTransaction(
    input.recipientSignedTxXdr,
    TESTNET_PASSPHRASE,
  );

  const reVerified = verifyCanonicalRecoveryTransaction(
    dualSignedXdr,
    quoteToExpectedTerms(input.quote),
  );

  if (reVerified.txHashHex !== input.expectedTxHash) {
    throw new CoreOrchestrationError(
      "TX_BODY_MISMATCH",
      "Provider-signed transaction hash differs from expected body hash — rejecting.",
      { httpStatus: 500 },
    );
  }

  assertTransactionSignedBy(dualSignedXdr, input.quote.recipientPublicKey, TESTNET_PASSPHRASE);
  assertTransactionSignedBy(dualSignedXdr, input.quote.providerPublicKey, TESTNET_PASSPHRASE);

  return {
    signedTxXdr: dualSignedXdr,
    txHashHex: reVerified.txHashHex,
    verifiedSigners: [input.quote.recipientPublicKey, input.quote.providerPublicKey],
  };
}

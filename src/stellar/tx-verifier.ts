import {
  FeeBumpTransaction,
  Keypair,
  MemoNone,
  Transaction,
  TransactionBuilder,
} from "@stellar/stellar-sdk";

type DecodedOperation = Transaction["operations"][number];
import type { StroopsString } from "@/domain";
import { StellarAdapterError } from "./errors";
import { TESTNET_PASSPHRASE } from "./network";
import { decimalToStroops } from "./normalizers";

export interface ExpectedRecoveryTerms {
  readonly networkPassphrase?: string | undefined;
  readonly providerPublicKey: string;
  readonly recipientPublicKey: string;
  readonly balanceId: string;
  readonly assetCode: string;
  readonly assetIssuer: string;
  readonly xlmFundingStroops: StroopsString;
  readonly providerCompensationStroops: StroopsString;
  readonly maxFeeStroops?: string | undefined;
}

export interface VerifiedRecoveryTransaction {
  readonly valid: true;
  readonly txHashHex: string;
  readonly networkPassphrase: string;
  readonly sourceAccount: string;
  readonly sequence: string;
  readonly feeStroops: string;
  readonly minTimeUnix: number;
  readonly maxTimeUnix: number;
  readonly signatureCount: number;
  readonly signerPublicKeysPresent: readonly string[];
}

function reject(message: string): never {
  throw new StellarAdapterError("TX_VALIDATION_FAILED", message);
}

export function decodeTestnetTransaction(
  xdr: string,
  expectedPassphrase: string = TESTNET_PASSPHRASE,
): Transaction {
  if (expectedPassphrase !== TESTNET_PASSPHRASE) {
    throw new StellarAdapterError(
      "UNSUPPORTED_NETWORK",
      "Transaction verification is strictly restricted to Stellar Testnet.",
    );
  }

  let parsed: Transaction | FeeBumpTransaction;
  try {
    parsed = TransactionBuilder.fromXDR(xdr, expectedPassphrase);
  } catch (error) {
    throw new StellarAdapterError(
      "TX_VALIDATION_FAILED",
      "Failed to decode transaction XDR for Stellar Testnet.",
      { cause: error },
    );
  }

  if (parsed instanceof FeeBumpTransaction) {
    reject("Fee-bump transaction envelopes are rejected by CLAIMLIFT MVP policy.");
  }

  return parsed;
}

function extractMatchingSigners(tx: Transaction, candidatePublicKeys: readonly string[]): string[] {
  const hash = tx.hash();
  const matched: string[] = [];

  for (const pubKey of candidatePublicKeys) {
    let keypair: Keypair;
    try {
      keypair = Keypair.fromPublicKey(pubKey);
    } catch {
      continue;
    }

    const hasValidSig = tx.signatures.some((decorated) => {
      try {
        return keypair.verify(hash, decorated.signature);
      } catch {
        return false;
      }
    });

    if (hasValidSig) {
      matched.push(pubKey);
    }
  }

  return matched;
}

function assertOperation0PaymentXlm(
  op: DecodedOperation | undefined,
  expected: ExpectedRecoveryTerms,
): void {
  if (!op || op.type !== "payment") {
    reject("Operation 0 must be a 'payment' operation transferring XLM to the recipient.");
  }
  if (op.source !== expected.providerPublicKey) {
    reject("Operation 0 source account must equal the provider public key.");
  }
  if (op.destination !== expected.recipientPublicKey) {
    reject("Operation 0 destination must equal the recipient public key.");
  }
  if (!op.asset.isNative()) {
    reject("Operation 0 must transfer native XLM.");
  }
  const actualStroops = decimalToStroops(op.amount);
  if (actualStroops !== expected.xlmFundingStroops) {
    reject(
      `Operation 0 XLM amount mismatch: expected ${expected.xlmFundingStroops} stroops, got ${actualStroops}.`,
    );
  }
}

function assertOperation1ChangeTrust(
  op: DecodedOperation | undefined,
  expected: ExpectedRecoveryTerms,
): void {
  if (!op || op.type !== "changeTrust") {
    reject("Operation 1 must be a 'changeTrust' operation for the target asset.");
  }
  if (op.source !== expected.recipientPublicKey) {
    reject("Operation 1 source account must equal the recipient public key.");
  }
  if (!("code" in op.line) || !("issuer" in op.line)) {
    reject("Operation 1 must establish a trustline for an issued asset.");
  }
  if (op.line.code !== expected.assetCode || op.line.issuer !== expected.assetIssuer) {
    reject(
      `Operation 1 asset mismatch: expected ${expected.assetCode}:${expected.assetIssuer}, got ${op.line.code}:${op.line.issuer}.`,
    );
  }
}

function assertOperation2ClaimBalance(
  op: DecodedOperation | undefined,
  expected: ExpectedRecoveryTerms,
): void {
  if (!op || op.type !== "claimClaimableBalance") {
    reject("Operation 2 must be a 'claimClaimableBalance' operation.");
  }
  if (op.source !== expected.recipientPublicKey) {
    reject("Operation 2 source account must equal the recipient public key.");
  }
  if (op.balanceId.toLowerCase() !== expected.balanceId.toLowerCase()) {
    reject(`Operation 2 balance ID mismatch: expected ${expected.balanceId}, got ${op.balanceId}.`);
  }
}

function assertOperation3PaymentAsset(
  op: DecodedOperation | undefined,
  expected: ExpectedRecoveryTerms,
): void {
  if (!op || op.type !== "payment") {
    reject("Operation 3 must be a 'payment' operation paying provider compensation.");
  }
  if (op.source !== expected.recipientPublicKey) {
    reject("Operation 3 source account must equal the recipient public key.");
  }
  if (op.destination !== expected.providerPublicKey) {
    reject("Operation 3 destination must equal the provider public key.");
  }
  if (op.asset.isNative()) {
    reject("Operation 3 must pay the agreed issued asset, not native XLM.");
  }
  if (op.asset.code !== expected.assetCode || op.asset.issuer !== expected.assetIssuer) {
    reject(
      `Operation 3 asset mismatch: expected ${expected.assetCode}:${expected.assetIssuer}, got ${op.asset.code}:${op.asset.issuer}.`,
    );
  }
  const actualStroops = decimalToStroops(op.amount);
  if (actualStroops !== expected.providerCompensationStroops) {
    reject(
      `Operation 3 compensation mismatch: expected ${expected.providerCompensationStroops} stroops, got ${actualStroops}.`,
    );
  }
}

/**
 * Independently decodes and validates a canonical 4-operation CLAIMLIFT recovery transaction XDR.
 * Rejects altered bodies, fee-bump envelopes, extra operations, memos, wrong issuers,
 * wrong amounts, missing finite time bounds, or non-Testnet passphrases.
 */
export function verifyCanonicalRecoveryTransaction(
  xdr: string,
  expected: ExpectedRecoveryTerms,
): VerifiedRecoveryTransaction {
  const networkPassphrase = expected.networkPassphrase ?? TESTNET_PASSPHRASE;
  const tx = decodeTestnetTransaction(xdr, networkPassphrase);

  if (tx.source !== expected.providerPublicKey) {
    reject("Transaction outer source account must equal the provider public key.");
  }

  if (tx.memo.type !== MemoNone) {
    reject("Unexpected memo on recovery transaction; memo must be none.");
  }

  const timeBounds = tx.timeBounds;
  if (!timeBounds) {
    reject("Recovery transaction must include finite timeBounds.");
  }
  const minTimeUnix = Number(timeBounds.minTime);
  const maxTimeUnix = Number(timeBounds.maxTime);
  if (!Number.isFinite(minTimeUnix) || !Number.isFinite(maxTimeUnix) || maxTimeUnix <= 0) {
    reject("Recovery transaction maxTime must be a finite positive timestamp.");
  }
  if (maxTimeUnix <= minTimeUnix) {
    reject("Recovery transaction maxTime must be strictly greater than minTime.");
  }

  if (expected.maxFeeStroops !== undefined && BigInt(tx.fee) > BigInt(expected.maxFeeStroops)) {
    reject(
      `Transaction fee ${tx.fee} stroops exceeds maximum allowed ${expected.maxFeeStroops} stroops.`,
    );
  }

  if (tx.operations.length !== 4) {
    reject(`Expected exactly 4 operations in recovery transaction, found ${tx.operations.length}.`);
  }

  assertOperation0PaymentXlm(tx.operations[0], expected);
  assertOperation1ChangeTrust(tx.operations[1], expected);
  assertOperation2ClaimBalance(tx.operations[2], expected);
  assertOperation3PaymentAsset(tx.operations[3], expected);

  const signerPublicKeysPresent = extractMatchingSigners(tx, [
    expected.recipientPublicKey,
    expected.providerPublicKey,
  ]);

  return {
    valid: true,
    txHashHex: Buffer.from(tx.hash()).toString("hex"),
    networkPassphrase,
    sourceAccount: tx.source,
    sequence: tx.sequence,
    feeStroops: tx.fee,
    minTimeUnix,
    maxTimeUnix,
    signatureCount: tx.signatures.length,
    signerPublicKeysPresent,
  };
}

export interface ExpectedSelfRecoveryTerms {
  readonly recipientPublicKey: string;
  readonly balanceId: string;
  readonly assetCode: string;
  readonly assetIssuer: string | null;
  readonly isNativeAsset: boolean;
  readonly maxFeeStroops?: string | undefined;
  readonly expectedSequence?: string | undefined;
}

/**
 * Cryptographically verifies a Route A (DIRECT_CLAIM) or Route B (SELF_FUNDED_TRUSTLINE_AND_CLAIM)
 * recipient-signed transaction on Stellar Testnet. Rejects unexpected operations or signers.
 */
export function verifySelfRecoveryTransaction(
  xdr: string,
  expected: ExpectedSelfRecoveryTerms,
  networkPassphrase: string = TESTNET_PASSPHRASE,
): {
  readonly route: "DIRECT_CLAIM" | "SELF_FUNDED_TRUSTLINE_AND_CLAIM";
  readonly txHashHex: string;
} {
  if (networkPassphrase !== TESTNET_PASSPHRASE) {
    reject("Self-recovery transactions are restricted to Stellar Testnet.");
  }

  let tx: Transaction;
  try {
    const parsed = TransactionBuilder.fromXDR(xdr, networkPassphrase);
    if (!(parsed instanceof Transaction)) {
      reject("Expected a standard Stellar transaction envelope.");
    }
    tx = parsed;
  } catch (error) {
    if (error instanceof StellarAdapterError) throw error;
    reject("Failed to decode self-recovery transaction XDR.");
  }

  if (tx.source !== expected.recipientPublicKey) {
    reject("Transaction source account does not match authenticated recipient.");
  }

  if (tx.memo.type !== MemoNone) {
    reject("Self-recovery transactions must use MemoNone.");
  }

  if (!tx.timeBounds || Number(tx.timeBounds.maxTime) <= 0) {
    reject("Self-recovery transactions must include bounded positive timeBounds.");
  }

  if (expected.maxFeeStroops !== undefined && BigInt(tx.fee) > BigInt(expected.maxFeeStroops)) {
    reject(`Transaction fee ${tx.fee} exceeds maximum allowed ${expected.maxFeeStroops}.`);
  }

  if (expected.expectedSequence !== undefined && tx.sequence !== expected.expectedSequence) {
    reject("Transaction sequence number does not match authorized draft.");
  }

  if (tx.operations.length === 1) {
    const op = tx.operations[0]!;
    if (op.type !== "claimClaimableBalance") {
      reject(`Expected claimClaimableBalance operation, found ${op.type}.`);
    }
    if ((op.source ?? tx.source) !== expected.recipientPublicKey) {
      reject("Claim operation source must be recipient.");
    }
    if (op.balanceId.toLowerCase() !== expected.balanceId.toLowerCase()) {
      reject("Claim operation balanceId does not match requested balanceId.");
    }
    assertTransactionSignedBy(xdr, expected.recipientPublicKey, networkPassphrase);
    return { route: "DIRECT_CLAIM", txHashHex: Buffer.from(tx.hash()).toString("hex") };
  }

  if (tx.operations.length === 2) {
    if (expected.isNativeAsset || !expected.assetIssuer) {
      reject("Two-operation self-recovery is only valid for issued assets requiring a trustline.");
    }
    const op0 = tx.operations[0]!;
    const op1 = tx.operations[1]!;
    if (op0.type !== "changeTrust") {
      reject(`Expected changeTrust as first operation, found ${op0.type}.`);
    }
    if ((op0.source ?? tx.source) !== expected.recipientPublicKey) {
      reject("Trustline operation source must be recipient.");
    }
    if (
      !("code" in op0.line) ||
      op0.line.code !== expected.assetCode ||
      op0.line.issuer !== expected.assetIssuer
    ) {
      reject("Trustline asset does not match the claimed asset.");
    }
    if (/^0(?:\.0+)?$/.test(op0.limit)) {
      reject("Trustline limit cannot be zero (trustline removal is not permitted).");
    }
    if (op1.type !== "claimClaimableBalance") {
      reject(`Expected claimClaimableBalance as second operation, found ${op1.type}.`);
    }
    if ((op1.source ?? tx.source) !== expected.recipientPublicKey) {
      reject("Claim operation source must be recipient.");
    }
    if (op1.balanceId.toLowerCase() !== expected.balanceId.toLowerCase()) {
      reject("Claim operation balanceId does not match requested balanceId.");
    }
    assertTransactionSignedBy(xdr, expected.recipientPublicKey, networkPassphrase);
    return {
      route: "SELF_FUNDED_TRUSTLINE_AND_CLAIM",
      txHashHex: Buffer.from(tx.hash()).toString("hex"),
    };
  }

  reject(
    `Expected 1 (DIRECT_CLAIM) or 2 (SELF_FUNDED_TRUSTLINE_AND_CLAIM) operations, found ${tx.operations.length}.`,
  );
}

/**
 * Verifies that a decoded Testnet transaction carries a valid cryptographic signature
 * from the specified Ed25519 public key.
 */
export function assertTransactionSignedBy(
  xdr: string,
  signerPublicKey: string,
  networkPassphrase: string = TESTNET_PASSPHRASE,
): string {
  const tx = decodeTestnetTransaction(xdr, networkPassphrase);
  const matched = extractMatchingSigners(tx, [signerPublicKey]);
  if (!matched.includes(signerPublicKey)) {
    throw new StellarAdapterError(
      "INVALID_SIGNATURE",
      `Transaction is missing a valid signature from required signer ${signerPublicKey}.`,
    );
  }
  return Buffer.from(tx.hash()).toString("hex");
}

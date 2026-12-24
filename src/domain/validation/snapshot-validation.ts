import { DomainError } from "@/domain/errors";
import { parseStroops } from "@/domain/pricing";
import type { ClaimSnapshot } from "@/domain/types";

const STELLAR_PUBLIC_KEY_PATTERN = /^G[A-Z2-7]{55}$/;
const BALANCE_ID_PATTERN = /^[0-9a-fA-F]{8,128}$/;

export function isValidStellarPublicKey(value: string): boolean {
  return STELLAR_PUBLIC_KEY_PATTERN.test(value);
}

export function isValidBalanceId(value: string): boolean {
  return BALANCE_ID_PATTERN.test(value);
}

function assertNonEmpty(value: string, fieldName: string): void {
  if (value.trim().length === 0) {
    throw new DomainError("INVALID_INPUT", `Field "${fieldName}" must not be empty.`, {
      details: { fieldName },
    });
  }
}

/**
 * Validates structural invariants of a ClaimSnapshot before rule evaluation.
 * Does not perform policy classification — only rejects malformed inputs.
 */
export function validateClaimSnapshotInput(snapshot: ClaimSnapshot): void {
  assertNonEmpty(snapshot.snapshotId, "snapshotId");
  assertNonEmpty(snapshot.observation.network, "observation.network");
  assertNonEmpty(snapshot.observation.networkPassphrase, "observation.networkPassphrase");
  assertNonEmpty(snapshot.observation.observedAt, "observation.observedAt");

  if (
    !Number.isInteger(snapshot.observation.ledgerSequence) ||
    snapshot.observation.ledgerSequence < 0
  ) {
    throw new DomainError(
      "INVALID_INPUT",
      "observation.ledgerSequence must be a non-negative integer.",
      { details: { ledgerSequence: snapshot.observation.ledgerSequence } },
    );
  }

  if (!isValidBalanceId(snapshot.balanceId)) {
    throw new DomainError(
      "INVALID_INPUT",
      `Invalid claimable balance ID format: "${snapshot.balanceId}".`,
      { details: { balanceId: snapshot.balanceId } },
    );
  }

  if (!isValidStellarPublicKey(snapshot.recipientPublicKey)) {
    throw new DomainError(
      "INVALID_INPUT",
      `Invalid recipient Stellar public key format: "${snapshot.recipientPublicKey}".`,
      { details: { recipientPublicKey: snapshot.recipientPublicKey } },
    );
  }

  assertNonEmpty(snapshot.asset.code, "asset.code");
  if (!isValidStellarPublicKey(snapshot.asset.issuer)) {
    throw new DomainError(
      "INVALID_INPUT",
      `Invalid asset issuer Stellar public key format: "${snapshot.asset.issuer}".`,
      { details: { issuer: snapshot.asset.issuer } },
    );
  }

  const claimAmount = parseStroops(snapshot.amountStroops, "amountStroops");
  if (claimAmount <= 0n) {
    throw new DomainError(
      "INVALID_AMOUNT",
      "Claimable balance amount must be greater than zero stroops.",
      { details: { amountStroops: snapshot.amountStroops } },
    );
  }

  parseStroops(snapshot.recipientAccount.xlmBalanceStroops, "recipientAccount.xlmBalanceStroops");
  parseStroops(
    snapshot.recipientAccount.minimumReserveStroops,
    "recipientAccount.minimumReserveStroops",
  );
  parseStroops(
    snapshot.recipientAccount.spendableXlmStroops,
    "recipientAccount.spendableXlmStroops",
  );
  parseStroops(
    snapshot.recipientAccount.estimatedTxFeeStroops,
    "recipientAccount.estimatedTxFeeStroops",
  );
  parseStroops(
    snapshot.recipientAccount.trustlineReserveDeltaStroops,
    "recipientAccount.trustlineReserveDeltaStroops",
  );

  if (snapshot.provider.minClaimAmountStroops !== null) {
    parseStroops(snapshot.provider.minClaimAmountStroops, "provider.minClaimAmountStroops");
  }
  if (snapshot.provider.maxClaimAmountStroops !== null) {
    parseStroops(snapshot.provider.maxClaimAmountStroops, "provider.maxClaimAmountStroops");
  }
  if (snapshot.provider.xlmFundingStroops !== null) {
    parseStroops(snapshot.provider.xlmFundingStroops, "provider.xlmFundingStroops");
  }
}

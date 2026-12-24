import { parseStroops } from "@/domain/pricing";
import {
  REASON_CODE_CATALOG,
  STELLAR_TESTNET_NETWORK_PASSPHRASE,
  type BlockedReasonCode,
  type ClaimSnapshot,
  type EligibleResult,
  type EligibilityResult,
  type OrdinaryReasonCode,
  type RecoveryReasonCode,
  type UnavailableReasonCode,
  type UnsupportedReasonCode,
} from "@/domain/types";

export interface RuleContext {
  readonly policyVersion: string;
  readonly snapshotId: string;
  readonly ledgerSequence: number;
  readonly estimatedRequiredXlmStroops: string;
}

function makeBlocked(
  ctx: RuleContext,
  reasonCode: BlockedReasonCode,
  requiredConditions: readonly string[],
  customExplanation?: string,
  secondaryReasonCodes: readonly RecoveryReasonCode[] = [],
): EligibilityResult {
  return {
    disposition: "BLOCKED",
    reasonCode,
    providerFundedRoutePermitted: false,
    availableMethods: [],
    policyVersion: ctx.policyVersion,
    snapshotId: ctx.snapshotId,
    ledgerSequence: ctx.ledgerSequence,
    explanation: customExplanation ?? REASON_CODE_CATALOG[reasonCode].defaultExplanation,
    requiredConditions,
    secondaryReasonCodes,
    estimatedRequiredXlmStroops: ctx.estimatedRequiredXlmStroops,
  };
}

function makeUnsupported(
  ctx: RuleContext,
  reasonCode: UnsupportedReasonCode,
  requiredConditions: readonly string[],
  customExplanation?: string,
  secondaryReasonCodes: readonly RecoveryReasonCode[] = [],
): EligibilityResult {
  return {
    disposition: "UNSUPPORTED",
    reasonCode,
    providerFundedRoutePermitted: false,
    availableMethods: [],
    policyVersion: ctx.policyVersion,
    snapshotId: ctx.snapshotId,
    ledgerSequence: ctx.ledgerSequence,
    explanation: customExplanation ?? REASON_CODE_CATALOG[reasonCode].defaultExplanation,
    requiredConditions,
    secondaryReasonCodes,
    estimatedRequiredXlmStroops: ctx.estimatedRequiredXlmStroops,
  };
}

function makeUnavailable(
  ctx: RuleContext,
  reasonCode: UnavailableReasonCode,
  requiredConditions: readonly string[],
  customExplanation?: string,
  secondaryReasonCodes: readonly RecoveryReasonCode[] = [],
): EligibilityResult {
  return {
    disposition: "UNAVAILABLE",
    reasonCode,
    providerFundedRoutePermitted: false,
    availableMethods: [],
    policyVersion: ctx.policyVersion,
    snapshotId: ctx.snapshotId,
    ledgerSequence: ctx.ledgerSequence,
    explanation: customExplanation ?? REASON_CODE_CATALOG[reasonCode].defaultExplanation,
    requiredConditions,
    secondaryReasonCodes,
    estimatedRequiredXlmStroops: ctx.estimatedRequiredXlmStroops,
  };
}

function makeOrdinary(
  ctx: RuleContext,
  reasonCode: OrdinaryReasonCode,
  requiredConditions: readonly string[],
  customExplanation?: string,
): EligibilityResult {
  return {
    disposition: "ORDINARY",
    reasonCode,
    providerFundedRoutePermitted: false,
    availableMethods: ["SELF_FUNDED_DIRECT"],
    policyVersion: ctx.policyVersion,
    snapshotId: ctx.snapshotId,
    ledgerSequence: ctx.ledgerSequence,
    explanation: customExplanation ?? REASON_CODE_CATALOG[reasonCode].defaultExplanation,
    requiredConditions,
    secondaryReasonCodes: [],
    estimatedRequiredXlmStroops: ctx.estimatedRequiredXlmStroops,
  };
}

export function makeEligibleResult(
  ctx: RuleContext,
  requiredConditions: readonly string[],
): EligibleResult {
  const reasonCode = "ELIGIBLE_MISSING_TRUSTLINE_PROVIDER_FUNDED";
  return {
    disposition: "ELIGIBLE",
    reasonCode,
    providerFundedRoutePermitted: true,
    availableMethods: ["PROVIDER_FUNDED_XLM", "SELF_FUNDED_DIRECT"],
    policyVersion: ctx.policyVersion,
    snapshotId: ctx.snapshotId,
    ledgerSequence: ctx.ledgerSequence,
    explanation: REASON_CODE_CATALOG[reasonCode].defaultExplanation,
    requiredConditions,
    secondaryReasonCodes: [],
    estimatedRequiredXlmStroops: ctx.estimatedRequiredXlmStroops,
  };
}

/**
 * Computes the spendable XLM required for the recipient to complete the claim.
 */
export function computeRequiredXlmStroops(snapshot: ClaimSnapshot): bigint {
  const txFee = parseStroops(
    snapshot.recipientAccount.estimatedTxFeeStroops,
    "estimatedTxFeeStroops",
  );
  if (snapshot.recipientAccount.hasRequiredTrustline) {
    return txFee;
  }
  const trustlineReserve = parseStroops(
    snapshot.recipientAccount.trustlineReserveDeltaStroops,
    "trustlineReserveDeltaStroops",
  );
  return trustlineReserve + txFee;
}

/**
 * Rule 1: Network scope and ledger-data trustworthiness (fail closed).
 */
export function evaluateNetworkAndDataRule(
  snapshot: ClaimSnapshot,
  ctx: RuleContext,
): EligibilityResult | null {
  if (
    snapshot.observation.network !== "TESTNET" ||
    snapshot.observation.networkPassphrase !== STELLAR_TESTNET_NETWORK_PASSPHRASE
  ) {
    return makeUnsupported(ctx, "UNSUPPORTED_NETWORK", [
      "Use Stellar Testnet with the official Testnet passphrase.",
    ]);
  }

  if (!snapshot.ledgerDataComplete) {
    const missing = snapshot.unavailableSources?.join(", ");
    const detail = missing
      ? `${REASON_CODE_CATALOG.UNAVAILABLE_LEDGER_DATA_INCOMPLETE.defaultExplanation} Missing sources: ${missing}.`
      : undefined;
    return makeUnavailable(
      ctx,
      "UNAVAILABLE_LEDGER_DATA_INCOMPLETE",
      ["Retry once complete ledger facts are available from a trusted endpoint."],
      detail,
    );
  }

  if (!snapshot.observation.isFresh) {
    return makeUnavailable(ctx, "UNAVAILABLE_LEDGER_DATA_STALE", [
      "Refresh the claim and account snapshot from a recent Stellar Testnet ledger.",
    ]);
  }

  return null;
}

/**
 * Rule 2: Claim lifecycle, claimant membership, validity window and predicate satisfaction.
 */
export function evaluateClaimLifecycleRule(
  snapshot: ClaimSnapshot,
  ctx: RuleContext,
): EligibilityResult | null {
  if (snapshot.claimStatus === "ALREADY_CLAIMED") {
    return makeBlocked(ctx, "BLOCKED_CLAIM_ALREADY_CLAIMED", [
      "No action can recover an already-claimed balance.",
    ]);
  }

  if (snapshot.claimStatus === "NOT_FOUND") {
    return makeBlocked(ctx, "BLOCKED_CLAIM_NOT_FOUND", [
      "Verify the claimable balance ID on Stellar Testnet.",
    ]);
  }

  if (!snapshot.claimant.isRecipientListed) {
    return makeBlocked(ctx, "BLOCKED_RECIPIENT_NOT_CLAIMANT", [
      "Connect the account listed as an eligible claimant on this claimable balance.",
    ]);
  }

  if (snapshot.claimWindow.isExpired) {
    return makeBlocked(ctx, "BLOCKED_CLAIM_EXPIRED", [
      "Claim window has closed; request a new payment from the sender if appropriate.",
    ]);
  }

  if (snapshot.claimWindow.isNotYetValid) {
    return makeBlocked(ctx, "BLOCKED_CLAIM_NOT_YET_VALID", [
      "Wait until the claim validity window opens before attempting to claim.",
    ]);
  }

  if (!snapshot.claimant.predicateSatisfied) {
    return makeBlocked(ctx, "BLOCKED_PREDICATE_NOT_SATISFIED", [
      "Satisfy the claimable balance predicate conditions before claiming.",
    ]);
  }

  return null;
}

/**
 * Rule 3: Asset control flags and issuer authorization state.
 */
export function evaluateAssetAndIssuerRule(
  snapshot: ClaimSnapshot,
  ctx: RuleContext,
): EligibilityResult | null {
  if (snapshot.assetFlags.unsupportedControlFlags.length > 0) {
    const flags = snapshot.assetFlags.unsupportedControlFlags.join(", ");
    return makeUnsupported(
      ctx,
      "UNSUPPORTED_ASSET_CONTROLS",
      ["Only assets without unsupported issuer control flags are eligible in the MVP."],
      `${REASON_CODE_CATALOG.UNSUPPORTED_ASSET_CONTROLS.defaultExplanation} Unsupported flags: ${flags}.`,
    );
  }

  if (snapshot.issuerAuthStatus === "UNKNOWN") {
    return makeUnavailable(ctx, "UNAVAILABLE_ISSUER_AUTH_UNKNOWN", [
      "Retry once issuer authorization status can be verified from the ledger.",
    ]);
  }

  if (snapshot.issuerAuthStatus === "REQUIRED_ABSENT") {
    return makeBlocked(ctx, "BLOCKED_ISSUER_AUTH_REQUIRED", [
      "Obtain trustline authorization directly from the asset issuer before attempting recovery.",
    ]);
  }

  if (snapshot.issuerAuthStatus === "REVOKED") {
    return makeBlocked(ctx, "BLOCKED_ISSUER_AUTH_REVOKED", [
      "Contact the asset issuer regarding revoked authorization.",
    ]);
  }

  return null;
}

/**
 * Rule 4: Recipient account existence, trustline presence and self-funded capability.
 */
export function evaluateRecipientAccountRule(
  snapshot: ClaimSnapshot,
  ctx: RuleContext,
): EligibilityResult | null {
  if (!snapshot.recipientAccount.exists) {
    return makeBlocked(ctx, "BLOCKED_ACCOUNT_NOT_CREATED", [
      "Recipient account must exist on Stellar Testnet before using the MVP 4-operation recovery route.",
    ]);
  }

  const spendableXlm = parseStroops(
    snapshot.recipientAccount.spendableXlmStroops,
    "spendableXlmStroops",
  );
  const requiredXlm = parseStroops(ctx.estimatedRequiredXlmStroops, "estimatedRequiredXlmStroops");

  if (snapshot.recipientAccount.hasRequiredTrustline) {
    if (spendableXlm >= requiredXlm) {
      return makeOrdinary(ctx, "ORDINARY_READY_TO_CLAIM_DIRECTLY", [
        "Submit a standard claim_claimable_balance operation directly using your wallet.",
      ]);
    }
    return makeBlocked(ctx, "BLOCKED_INSUFFICIENT_XLM_NO_PROVIDER_ROUTE", [
      "Fund the account with enough Testnet XLM to cover transaction fees; MVP provider recovery applies only to missing-trustline cases.",
    ]);
  }

  if (spendableXlm >= requiredXlm) {
    return makeOrdinary(ctx, "ORDINARY_SELF_FUNDED_TRUSTLINE_AVAILABLE", [
      "Add the required trustline and claim directly using your existing spendable XLM.",
    ]);
  }

  return null;
}

/**
 * Rule 5: Provider availability, asset support, inventory and policy amount bounds.
 */
export function evaluateProviderRouteRule(
  snapshot: ClaimSnapshot,
  ctx: RuleContext,
): EligibilityResult | null {
  if (!snapshot.provider.available) {
    return makeUnavailable(ctx, "UNAVAILABLE_PROVIDER_OFFLINE", [
      "Retry later when a supported Testnet provider is online.",
    ]);
  }

  if (!snapshot.provider.supportsAsset) {
    return makeUnsupported(ctx, "UNSUPPORTED_ASSET", [
      "This asset code and issuer pair is not enabled under the active provider policy.",
    ]);
  }

  if (!snapshot.provider.hasSufficientInventory) {
    return makeUnavailable(ctx, "UNAVAILABLE_PROVIDER_INSUFFICIENT_INVENTORY", [
      "Retry once the provider replenishes bounded Testnet XLM inventory.",
    ]);
  }

  const claimAmount = parseStroops(snapshot.amountStroops, "amountStroops");
  const minAmount =
    snapshot.provider.minClaimAmountStroops !== null
      ? parseStroops(snapshot.provider.minClaimAmountStroops, "provider.minClaimAmountStroops")
      : null;
  const maxAmount =
    snapshot.provider.maxClaimAmountStroops !== null
      ? parseStroops(snapshot.provider.maxClaimAmountStroops, "provider.maxClaimAmountStroops")
      : null;

  if (
    (minAmount !== null && claimAmount < minAmount) ||
    (maxAmount !== null && claimAmount > maxAmount)
  ) {
    return makeUnsupported(ctx, "UNSUPPORTED_CLAIM_AMOUNT_OUT_OF_RANGE", [
      "Claim amount must fall within the active provider policy minimum and maximum limits.",
    ]);
  }

  return null;
}

import type { RecoveryMethod, StroopsString } from "./common";

export type RecoveryDisposition =
  "ELIGIBLE" | "ORDINARY" | "BLOCKED" | "UNSUPPORTED" | "UNAVAILABLE";

export type EligibleReasonCode = "ELIGIBLE_MISSING_TRUSTLINE_PROVIDER_FUNDED";

export type OrdinaryReasonCode =
  "ORDINARY_READY_TO_CLAIM_DIRECTLY" | "ORDINARY_SELF_FUNDED_TRUSTLINE_AVAILABLE";

export type BlockedReasonCode =
  | "BLOCKED_CLAIM_ALREADY_CLAIMED"
  | "BLOCKED_CLAIM_NOT_FOUND"
  | "BLOCKED_CLAIM_EXPIRED"
  | "BLOCKED_CLAIM_NOT_YET_VALID"
  | "BLOCKED_RECIPIENT_NOT_CLAIMANT"
  | "BLOCKED_PREDICATE_NOT_SATISFIED"
  | "BLOCKED_ISSUER_AUTH_REQUIRED"
  | "BLOCKED_ISSUER_AUTH_REVOKED"
  | "BLOCKED_ACCOUNT_NOT_CREATED"
  | "BLOCKED_INSUFFICIENT_XLM_NO_PROVIDER_ROUTE";

export type UnsupportedReasonCode =
  | "UNSUPPORTED_NETWORK"
  | "UNSUPPORTED_ASSET_CONTROLS"
  | "UNSUPPORTED_ASSET"
  | "UNSUPPORTED_CLAIM_AMOUNT_OUT_OF_RANGE";

export type UnavailableReasonCode =
  | "UNAVAILABLE_LEDGER_DATA_INCOMPLETE"
  | "UNAVAILABLE_LEDGER_DATA_STALE"
  | "UNAVAILABLE_ISSUER_AUTH_UNKNOWN"
  | "UNAVAILABLE_PROVIDER_OFFLINE"
  | "UNAVAILABLE_PROVIDER_INSUFFICIENT_INVENTORY";

export type RecoveryReasonCode =
  | EligibleReasonCode
  | OrdinaryReasonCode
  | BlockedReasonCode
  | UnsupportedReasonCode
  | UnavailableReasonCode;

export interface ReasonCodeMeta {
  readonly code: RecoveryReasonCode;
  readonly disposition: RecoveryDisposition;
  readonly label: string;
  readonly defaultExplanation: string;
  readonly retryable: boolean;
}

export const REASON_CODE_CATALOG: Readonly<Record<RecoveryReasonCode, ReasonCodeMeta>> = {
  ELIGIBLE_MISSING_TRUSTLINE_PROVIDER_FUNDED: {
    code: "ELIGIBLE_MISSING_TRUSTLINE_PROVIDER_FUNDED",
    disposition: "ELIGIBLE",
    label: "Eligible for provider-funded recovery",
    defaultExplanation:
      "The recipient lacks the required trustline and sufficient spendable XLM, issuer and claim conditions are satisfied, and a provider-funded XLM recovery route is available under policy.",
    retryable: false,
  },
  ORDINARY_READY_TO_CLAIM_DIRECTLY: {
    code: "ORDINARY_READY_TO_CLAIM_DIRECTLY",
    disposition: "ORDINARY",
    label: "Direct claim available",
    defaultExplanation:
      "The recipient already holds the required trustline and sufficient spendable XLM to claim directly without a provider.",
    retryable: false,
  },
  ORDINARY_SELF_FUNDED_TRUSTLINE_AVAILABLE: {
    code: "ORDINARY_SELF_FUNDED_TRUSTLINE_AVAILABLE",
    disposition: "ORDINARY",
    label: "Self-funded trustline available",
    defaultExplanation:
      "The recipient is missing the trustline but already has sufficient spendable XLM to establish it and claim directly without paying a provider.",
    retryable: false,
  },
  BLOCKED_CLAIM_ALREADY_CLAIMED: {
    code: "BLOCKED_CLAIM_ALREADY_CLAIMED",
    disposition: "BLOCKED",
    label: "Claim already claimed",
    defaultExplanation:
      "This claimable balance has already been claimed on the ledger. No recovery route is available.",
    retryable: false,
  },
  BLOCKED_CLAIM_NOT_FOUND: {
    code: "BLOCKED_CLAIM_NOT_FOUND",
    disposition: "BLOCKED",
    label: "Claim not found",
    defaultExplanation:
      "The specified claimable balance does not exist on the observed ledger. No recovery route is available.",
    retryable: false,
  },
  BLOCKED_CLAIM_EXPIRED: {
    code: "BLOCKED_CLAIM_EXPIRED",
    disposition: "BLOCKED",
    label: "Claim window expired",
    defaultExplanation:
      "The claimable balance validity window has expired for this claimant. Adding XLM cannot make it claimable.",
    retryable: false,
  },
  BLOCKED_CLAIM_NOT_YET_VALID: {
    code: "BLOCKED_CLAIM_NOT_YET_VALID",
    disposition: "BLOCKED",
    label: "Claim window not yet open",
    defaultExplanation:
      "The claimable balance predicate is not yet valid at the observed ledger time. Retry once the claim window opens.",
    retryable: true,
  },
  BLOCKED_RECIPIENT_NOT_CLAIMANT: {
    code: "BLOCKED_RECIPIENT_NOT_CLAIMANT",
    disposition: "BLOCKED",
    label: "Recipient not listed as claimant",
    defaultExplanation:
      "The target recipient account is not listed as an eligible claimant on this claimable balance.",
    retryable: false,
  },
  BLOCKED_PREDICATE_NOT_SATISFIED: {
    code: "BLOCKED_PREDICATE_NOT_SATISFIED",
    disposition: "BLOCKED",
    label: "Claim predicate not satisfied",
    defaultExplanation:
      "The claimable balance predicate conditions are not satisfied at the observed ledger state.",
    retryable: false,
  },
  BLOCKED_ISSUER_AUTH_REQUIRED: {
    code: "BLOCKED_ISSUER_AUTH_REQUIRED",
    disposition: "BLOCKED",
    label: "Issuer authorization required",
    defaultExplanation:
      "The asset issuer requires explicit trustline authorization that has not been granted. An XLM top-up cannot resolve this.",
    retryable: false,
  },
  BLOCKED_ISSUER_AUTH_REVOKED: {
    code: "BLOCKED_ISSUER_AUTH_REVOKED",
    disposition: "BLOCKED",
    label: "Issuer authorization revoked",
    defaultExplanation:
      "The asset issuer has revoked authorization for this recipient account. No recovery offer can be presented.",
    retryable: false,
  },
  BLOCKED_ACCOUNT_NOT_CREATED: {
    code: "BLOCKED_ACCOUNT_NOT_CREATED",
    disposition: "BLOCKED",
    label: "Recipient account not created",
    defaultExplanation:
      "The recipient account does not exist on the observed ledger. The MVP 4-operation route targets existing accounts missing a trustline and/or XLM for trustline reserve and fees.",
    retryable: false,
  },
  BLOCKED_INSUFFICIENT_XLM_NO_PROVIDER_ROUTE: {
    code: "BLOCKED_INSUFFICIENT_XLM_NO_PROVIDER_ROUTE",
    disposition: "BLOCKED",
    label: "Insufficient XLM without eligible provider route",
    defaultExplanation:
      "The recipient already holds the trustline but lacks spendable XLM for transaction fees. The MVP provider-funded route only covers missing-trustline recovery.",
    retryable: false,
  },
  UNSUPPORTED_NETWORK: {
    code: "UNSUPPORTED_NETWORK",
    disposition: "UNSUPPORTED",
    label: "Unsupported Stellar network",
    defaultExplanation:
      "Only Stellar Testnet is supported in this MVP. Mainnet and unrecognized network passphrases are rejected.",
    retryable: false,
  },
  UNSUPPORTED_ASSET_CONTROLS: {
    code: "UNSUPPORTED_ASSET_CONTROLS",
    disposition: "UNSUPPORTED",
    label: "Unsupported asset control flags",
    defaultExplanation:
      "This asset uses issuer control flags outside the supported MVP policy set and cannot be recovered through CLAIMLIFT.",
    retryable: false,
  },
  UNSUPPORTED_ASSET: {
    code: "UNSUPPORTED_ASSET",
    disposition: "UNSUPPORTED",
    label: "Asset not supported by provider policy",
    defaultExplanation:
      "The observed issued asset (code and issuer pair) is not currently enabled under the active recovery policy.",
    retryable: false,
  },
  UNSUPPORTED_CLAIM_AMOUNT_OUT_OF_RANGE: {
    code: "UNSUPPORTED_CLAIM_AMOUNT_OUT_OF_RANGE",
    disposition: "UNSUPPORTED",
    label: "Claim amount outside policy bounds",
    defaultExplanation:
      "The claimable balance amount falls outside the minimum or maximum recovery limits defined by the active policy.",
    retryable: false,
  },
  UNAVAILABLE_LEDGER_DATA_INCOMPLETE: {
    code: "UNAVAILABLE_LEDGER_DATA_INCOMPLETE",
    disposition: "UNAVAILABLE",
    label: "Incomplete ledger data",
    defaultExplanation:
      "One or more required ledger facts could not be retrieved. CLAIMLIFT fails closed until trusted data is available.",
    retryable: true,
  },
  UNAVAILABLE_LEDGER_DATA_STALE: {
    code: "UNAVAILABLE_LEDGER_DATA_STALE",
    disposition: "UNAVAILABLE",
    label: "Stale ledger snapshot",
    defaultExplanation:
      "The ledger snapshot is too old to safely evaluate eligibility. Refresh account and claim state before retrying.",
    retryable: true,
  },
  UNAVAILABLE_ISSUER_AUTH_UNKNOWN: {
    code: "UNAVAILABLE_ISSUER_AUTH_UNKNOWN",
    disposition: "UNAVAILABLE",
    label: "Issuer authorization status unknown",
    defaultExplanation:
      "Issuer authorization status could not be confirmed from current ledger facts. Failing closed.",
    retryable: true,
  },
  UNAVAILABLE_PROVIDER_OFFLINE: {
    code: "UNAVAILABLE_PROVIDER_OFFLINE",
    disposition: "UNAVAILABLE",
    label: "Provider service unavailable",
    defaultExplanation:
      "The recovery provider is currently unavailable. Retry later when provider availability is restored.",
    retryable: true,
  },
  UNAVAILABLE_PROVIDER_INSUFFICIENT_INVENTORY: {
    code: "UNAVAILABLE_PROVIDER_INSUFFICIENT_INVENTORY",
    disposition: "UNAVAILABLE",
    label: "Insufficient provider inventory",
    defaultExplanation:
      "The provider currently lacks sufficient bounded Testnet XLM inventory to fulfill this recovery.",
    retryable: true,
  },
};

export interface BaseEligibilityResult {
  readonly policyVersion: string;
  readonly snapshotId: string;
  readonly ledgerSequence: number;
  readonly explanation: string;
  readonly requiredConditions: readonly string[];
  readonly secondaryReasonCodes: readonly RecoveryReasonCode[];
  readonly estimatedRequiredXlmStroops: StroopsString;
}

export interface EligibleResult extends BaseEligibilityResult {
  readonly disposition: "ELIGIBLE";
  readonly reasonCode: EligibleReasonCode;
  readonly providerFundedRoutePermitted: true;
  readonly availableMethods: readonly RecoveryMethod[];
}

export interface OrdinaryResult extends BaseEligibilityResult {
  readonly disposition: "ORDINARY";
  readonly reasonCode: OrdinaryReasonCode;
  readonly providerFundedRoutePermitted: false;
  readonly availableMethods: readonly ["SELF_FUNDED_DIRECT"];
}

export interface BlockedResult extends BaseEligibilityResult {
  readonly disposition: "BLOCKED";
  readonly reasonCode: BlockedReasonCode;
  readonly providerFundedRoutePermitted: false;
  readonly availableMethods: readonly [];
}

export interface UnsupportedResult extends BaseEligibilityResult {
  readonly disposition: "UNSUPPORTED";
  readonly reasonCode: UnsupportedReasonCode;
  readonly providerFundedRoutePermitted: false;
  readonly availableMethods: readonly [];
}

export interface UnavailableResult extends BaseEligibilityResult {
  readonly disposition: "UNAVAILABLE";
  readonly reasonCode: UnavailableReasonCode;
  readonly providerFundedRoutePermitted: false;
  readonly availableMethods: readonly [];
}

export type EligibilityResult =
  EligibleResult | OrdinaryResult | BlockedResult | UnsupportedResult | UnavailableResult;

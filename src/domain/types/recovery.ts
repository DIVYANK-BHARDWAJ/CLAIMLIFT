import type { IsoTimestamp, IssuedAsset, StellarNetwork, StroopsString } from "./common";

export type AttemptStatus =
  | "CREATED"
  | "ELIGIBILITY_CHECKED"
  | "QUOTED"
  | "ACCEPTED"
  | "DRAFTED"
  | "RECIPIENT_SIGNED"
  | "PROVIDER_SIGNED"
  | "SUBMITTED"
  | "UNKNOWN"
  | "CONFIRMED"
  | "FAILED"
  | "REJECTED"
  | "EXPIRED"
  | "CANCELLED";

export type TerminalAttemptStatus = "CONFIRMED" | "FAILED" | "REJECTED" | "EXPIRED" | "CANCELLED";

/**
 * Mechanism used to supply XLM in a provider-funded recovery route.
 * Explicitly distinguishes an outright XLM transfer from native reserve sponsorship.
 */
export type FundingMechanism = "OUTRIGHT_XLM_TRANSFER";

export interface RecoveryQuoteBreakdown {
  readonly grossClaimAmountStroops: StroopsString;
  readonly xlmFundingStroops: StroopsString;
  readonly fundingMechanism: FundingMechanism;
  readonly providerCompensationStroops: StroopsString;
  readonly platformFeeStroops: StroopsString;
  readonly estimatedNetworkFeeStroops: StroopsString;
  readonly trustlineReserveDeltaStroops: StroopsString;
  readonly expectedNetAssetAmountStroops: StroopsString;
  readonly expectedRemainingSpendableXlmStroops: StroopsString;
}

export interface RecoveryQuote {
  readonly quoteId: string;
  readonly network: StellarNetwork;
  readonly providerId: string;
  readonly providerPublicKey: string;
  readonly recipientPublicKey: string;
  readonly balanceId: string;
  readonly asset: IssuedAsset;
  readonly breakdown: RecoveryQuoteBreakdown;
  readonly policyVersion: string;
  readonly createdAt: IsoTimestamp;
  readonly expiresAt: IsoTimestamp;
}

export interface AttemptStateTransitionRecord {
  readonly from: AttemptStatus | null;
  readonly to: AttemptStatus;
  readonly reason: string;
  readonly actor: "SYSTEM" | "RECIPIENT" | "PROVIDER" | "RECONCILER";
  readonly timestamp: IsoTimestamp;
  readonly metadata?: Readonly<Record<string, string | number | boolean | null>> | undefined;
}

export interface RecoveryAttempt {
  readonly attemptId: string;
  readonly sessionId: string;
  readonly idempotencyKey: string;
  readonly requestBodyDigest: string;
  readonly network: StellarNetwork;
  readonly recipientPublicKey: string;
  readonly balanceId: string;
  readonly asset: IssuedAsset;
  readonly status: AttemptStatus;
  readonly quoteId: string | null;
  readonly recoveryRoute?: RecoveryRouteType | undefined;
  readonly txBodyHash: string | null;
  readonly expectedTxHash: string | null;
  readonly ledgerSequence: number | null;
  readonly lastErrorCode: string | null;
  readonly reconciliationAttempts: number;
  readonly createdAt: IsoTimestamp;
  readonly updatedAt: IsoTimestamp;
  readonly history: readonly AttemptStateTransitionRecord[];
}

export type ReceiptVerificationStatus = "VERIFIED" | "MISMATCH" | "NOT_FOUND";

export type RecoveryRouteType =
  | "DIRECT_CLAIM"
  | "SELF_FUNDED_TRUSTLINE_AND_CLAIM"
  | "PROVIDER_FUNDED_XLM";

export interface ReceiptOperationCheck {
  readonly index: number;
  readonly operationType:
    | "PAYMENT_XLM_TO_RECIPIENT"
    | "CHANGE_TRUST"
    | "CLAIM_CLAIMABLE_BALANCE"
    | "PAYMENT_ASSET_TO_PROVIDER";
  readonly sourceAccount: string;
  readonly matched: boolean;
  readonly detail: string;
}

export interface RecoveryReceipt {
  readonly receiptId: string;
  readonly network: StellarNetwork;
  readonly recoveryRoute?: RecoveryRouteType | undefined;
  readonly txHash: string;
  readonly attemptId: string;
  readonly quoteId: string;
  readonly balanceId: string;
  readonly asset: IssuedAsset;
  readonly recipientPublicKey: string;
  readonly providerPublicKey: string;
  readonly ledgerSequence: number;
  readonly verifiedAt: IsoTimestamp;
  readonly verificationStatus: ReceiptVerificationStatus;
  readonly actualGrossClaimedStroops: StroopsString;
  readonly actualProviderCompensationStroops: StroopsString;
  readonly actualRecipientNetStroops: StroopsString;
  readonly actualXlmFundedStroops: StroopsString;
  readonly actualNetworkFeeStroops: StroopsString;
  readonly operationChecks: readonly ReceiptOperationCheck[];
}

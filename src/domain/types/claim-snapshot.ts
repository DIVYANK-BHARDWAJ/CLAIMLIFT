import type {
  AssetControlFlags,
  ClaimStatus,
  IsoTimestamp,
  IssuedAsset,
  IssuerAuthStatus,
  StellarNetwork,
  StroopsString,
} from "./common";

export interface LedgerObservation {
  readonly network: StellarNetwork | string;
  readonly networkPassphrase: string;
  readonly ledgerSequence: number;
  readonly observedAt: IsoTimestamp;
  /**
   * Whether the caller considers the ledger snapshot fresh enough for policy evaluation.
   * Fail closed: if false or unavailable, eligibility must not return ELIGIBLE.
   */
  readonly isFresh: boolean;
}

export interface ClaimWindow {
  readonly validFrom: IsoTimestamp | null;
  readonly validUntil: IsoTimestamp | null;
  readonly isNotYetValid: boolean;
  readonly isExpired: boolean;
}

export interface ClaimantEligibility {
  readonly isRecipientListed: boolean;
  readonly predicateSatisfied: boolean;
  readonly predicateSummary: string;
}

export interface RecipientAccountState {
  readonly exists: boolean;
  readonly xlmBalanceStroops: StroopsString;
  readonly minimumReserveStroops: StroopsString;
  readonly spendableXlmStroops: StroopsString;
  readonly hasRequiredTrustline: boolean;
  readonly estimatedTxFeeStroops: StroopsString;
  /**
   * Additional base-reserve requirement introduced by establishing the missing trustline.
   * Zero when the recipient already holds the trustline.
   */
  readonly trustlineReserveDeltaStroops: StroopsString;
}

export interface ProviderAvailabilitySnapshot {
  readonly available: boolean;
  readonly providerId: string | null;
  readonly supportsAsset: boolean;
  readonly hasSufficientInventory: boolean;
  readonly minClaimAmountStroops: StroopsString | null;
  readonly maxClaimAmountStroops: StroopsString | null;
  readonly xlmFundingStroops: StroopsString | null;
  readonly quotePolicyVersion: string | null;
}

/**
 * Pure, immutable snapshot of observed Stellar facts for a single claimable balance.
 * Produced by the read adapter (Milestone 3); consumed by the deterministic decision engine.
 */
export interface ClaimSnapshot {
  readonly snapshotId: string;
  readonly observation: LedgerObservation;
  readonly balanceId: string;
  readonly recipientPublicKey: string;
  readonly asset: IssuedAsset;
  readonly amountStroops: StroopsString;
  readonly claimStatus: ClaimStatus;
  readonly claimWindow: ClaimWindow;
  readonly claimant: ClaimantEligibility;
  readonly issuerAuthStatus: IssuerAuthStatus;
  readonly assetFlags: AssetControlFlags;
  readonly recipientAccount: RecipientAccountState;
  readonly provider: ProviderAvailabilitySnapshot;
  /**
   * Indicates whether all required ledger facts were successfully retrieved.
   * When false, the engine fails closed with UNAVAILABLE.
   */
  readonly ledgerDataComplete: boolean;
  /**
   * Optional list of missing or untrusted data sources when ledgerDataComplete is false.
   */
  readonly unavailableSources?: readonly string[] | undefined;
}

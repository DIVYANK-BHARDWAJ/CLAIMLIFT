import type { ClaimSnapshot, EligibilityResult, StroopsString } from "@/domain";

export interface ProviderQuoteOffer {
  readonly providerId: string;
  readonly providerPublicKey: string;
  readonly xlmFundingStroops: StroopsString;
  readonly providerCompensationStroops: StroopsString;
  readonly platformFeeStroops: StroopsString;
  readonly estimatedNetworkFeeStroops: StroopsString;
  readonly quoteTtlSeconds: number;
  readonly policyVersion: string;
}

/**
 * Member 2 implements this port against real Testnet provider inventory and pricing policy.
 */
export interface ProviderCatalogPort {
  getQuoteOfferForClaim(
    snapshot: ClaimSnapshot,
    eligibility: EligibilityResult,
  ): Promise<ProviderQuoteOffer | null>;
}

/**
 * Isolated server-side signer boundary for the Testnet provider.
 * Must NEVER accept arbitrary caller-supplied XDR without independent validation.
 */
export interface ProviderSignerPort {
  getPublicKey(): Promise<string>;
  signVerifiedTransaction(xdr: string, networkPassphrase: string): Promise<string>;
}

export interface HorizonSubmissionOutcome {
  readonly outcome: "SUBMITTED" | "TIMEOUT" | "REJECTED";
  readonly txHash: string | null;
  readonly ledgerSequence: number | null;
  readonly errorMessage: string | null;
}

export interface LedgerTransactionLookupResult {
  readonly found: boolean;
  readonly successful: boolean;
  readonly txHash: string;
  readonly ledgerSequence: number | null;
  readonly envelopeXdr: string | null;
  readonly feeChargedStroops: string | null;
  readonly actualClaimedStroops?: string | null | undefined;
  readonly actualXlmFundedStroops?: string | null | undefined;
  readonly actualProviderCompensationStroops?: string | null | undefined;
}

export interface StellarSubmitterPort {
  submitTransaction(signedTxXdr: string): Promise<HorizonSubmissionOutcome>;
  lookupTransactionByHash(txHash: string): Promise<LedgerTransactionLookupResult>;
}

/**
 * MVP is strictly Stellar Testnet only. Mainnet is explicitly out of scope.
 */
export type StellarNetwork = "TESTNET";

export const STELLAR_TESTNET_NETWORK_PASSPHRASE = "Test SDF Network ; September 2015";

/**
 * Decimal integer string denominated in stroops (1 unit = 10,000,000 stroops).
 * Stored as string to preserve exact precision without floating-point drift.
 */
export type StroopsString = string;

/**
 * ISO-8601 UTC timestamp string.
 */
export type IsoTimestamp = string;

export interface IssuedAsset {
  readonly code: string;
  readonly issuer: string;
}

export type RecoveryMethod = "PROVIDER_FUNDED_XLM" | "SELF_FUNDED_DIRECT";

export type ClaimStatus = "CLAIMABLE" | "ALREADY_CLAIMED" | "NOT_FOUND";

export type IssuerAuthStatus =
  "NOT_REQUIRED" | "AUTHORIZED" | "REQUIRED_ABSENT" | "REVOKED" | "UNKNOWN";

export interface AssetControlFlags {
  readonly authRequired: boolean;
  readonly authRevocable: boolean;
  readonly authClawbackEnabled: boolean;
  /**
   * Any asset/issuer flag outside the MVP supported policy set.
   */
  readonly unsupportedControlFlags: readonly string[];
}

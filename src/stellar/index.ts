/**
 * Stellar integration layer entry point.
 *
 * Isolates all official Stellar SDK calls, Testnet passphrase guards,
 * read adapters, and normalizers. Strictly read-only in Milestone 3.
 */
export const STELLAR_ADAPTER_VERSION = "0.4.0";

export { isStellarAdapterError, StellarAdapterError, type StellarAdapterErrorCode } from "./errors";

export {
  buildCanonicalRecoveryTransaction,
  buildRecoveryTxParamsFromQuote,
  stroopsToStellarDecimal,
  type BuiltRecoveryTransaction,
  type DecodedRecoveryOperationSummary,
  type RecoveryTxParams,
} from "./tx-builder";

export {
  assertTransactionSignedBy,
  verifyCanonicalRecoveryTransaction,
  type ExpectedRecoveryTerms,
  type VerifiedRecoveryTransaction,
} from "./tx-verifier";

export {
  getStellarTestnetExplorerTxUrl,
  TX_HASH_HEX_PATTERN,
  verifyTransactionOnTestnet,
  type IndependentReceiptVerification,
  type IndependentVerificationStatus,
  type VerifiedOperationDetail,
} from "./receipt-verifier";

export {
  FORBIDDEN_MAINNET_HOSTS,
  resolveTestnetConfig,
  TESTNET_HORIZON_URL,
  TESTNET_NETWORK,
  TESTNET_PASSPHRASE,
  type StellarTestnetConfig,
} from "./network";

export {
  assertValidEd25519PublicKey,
  createTestnetHorizonClient,
  type HorizonAccountBalance,
  type HorizonAccountSummaryResponse,
  type HorizonAssetRecord,
  type HorizonClaimableBalanceRecord,
  type HorizonClaimantPredicate,
  type HorizonClaimantRecord,
  type HorizonLatestLedgerResponse,
  type StellarHorizonClient,
} from "./horizon-client";

export {
  computeMinimumReserveStroops,
  decimalToStroops,
  NO_LIVE_PROVIDER_SNAPSHOT,
  normalizeAccountSummary,
  normalizeClaimableBalanceToSnapshot,
  parseHorizonAssetString,
  type NormalizedAccountSummary,
  type NormalizedBalance,
  type NormalizedClaimResult,
  type NormalizeClaimSnapshotInput,
  type ParsedHorizonAsset,
} from "./normalizers";

export {
  checkLedgerFreshness,
  DEFAULT_MAX_LEDGER_AGE_SECONDS,
  inspectAccountClaims,
  inspectSingleClaim,
  type AccountInspectionResponse,
  type InspectedClaimItem,
} from "./read-adapter";

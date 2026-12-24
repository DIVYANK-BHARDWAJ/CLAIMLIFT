import {
  formatStroops,
  type ClaimSnapshot,
  type ClaimWindow,
  type IssuerAuthStatus,
  type ProviderAvailabilitySnapshot,
  type StroopsString,
} from "@/domain";
import { StellarAdapterError } from "./errors";
import type {
  HorizonAccountSummaryResponse,
  HorizonAssetRecord,
  HorizonClaimableBalanceRecord,
  HorizonClaimantPredicate,
  HorizonLatestLedgerResponse,
} from "./horizon-client";
import { TESTNET_NETWORK } from "./network";

const STROOPS_DECIMALS = 7;
const ESTIMATED_RECOVERY_OPS = 4n;

/**
 * Converts a Horizon decimal amount string (e.g. "100.1234567") into an exact integer
 * stroops string using pure string manipulation (zero floating-point arithmetic).
 */
export function decimalToStroops(decimalAmount: string): StroopsString {
  const trimmed = decimalAmount.trim();
  if (!/^\d+(?:\.\d{1,7})?$/.test(trimmed)) {
    throw new StellarAdapterError(
      "INVALID_HORIZON_RESPONSE",
      `Unable to convert Horizon amount "${decimalAmount}" to exact stroops.`,
    );
  }
  const parts = trimmed.split(".");
  const whole = parts[0] ?? "0";
  const frac = (parts[1] ?? "").padEnd(STROOPS_DECIMALS, "0");
  const combined = BigInt(whole) * 10n ** BigInt(STROOPS_DECIMALS) + BigInt(frac);
  return formatStroops(combined);
}

export interface ParsedHorizonAsset {
  readonly isNative: boolean;
  readonly code: string;
  readonly issuer: string | null;
}

export function parseHorizonAssetString(assetString: string): ParsedHorizonAsset {
  if (assetString === "native") {
    return { isNative: true, code: "XLM", issuer: null };
  }
  const colonIndex = assetString.indexOf(":");
  if (colonIndex <= 0 || colonIndex === assetString.length - 1) {
    throw new StellarAdapterError(
      "INVALID_HORIZON_RESPONSE",
      `Unexpected Horizon asset identifier "${assetString}".`,
    );
  }
  return {
    isNative: false,
    code: assetString.slice(0, colonIndex),
    issuer: assetString.slice(colonIndex + 1),
  };
}

export interface NormalizedBalance {
  readonly assetType: string;
  readonly assetCode: string;
  readonly assetIssuer: string | null;
  readonly balance: string;
  readonly balanceStroops: StroopsString;
  readonly isAuthorized: boolean | null;
}

export interface NormalizedAccountSummary {
  readonly exists: boolean;
  readonly accountId: string;
  readonly sequence: string | null;
  readonly lastModifiedLedger: number | null;
  readonly subentryCount: number;
  readonly xlmBalance: string;
  readonly xlmBalanceStroops: StroopsString;
  readonly minimumReserveStroops: StroopsString;
  readonly spendableXlmStroops: StroopsString;
  readonly trustlines: readonly NormalizedBalance[];
  readonly balances: readonly NormalizedBalance[];
}

export function computeMinimumReserveStroops(
  account: HorizonAccountSummaryResponse,
  baseReserveInStroops: number,
): bigint {
  const baseReserve = BigInt(baseReserveInStroops);
  const entries = BigInt(
    2 + account.subentry_count + account.num_sponsoring - account.num_sponsored,
  );
  return entries > 0n ? entries * baseReserve : 0n;
}

export function normalizeAccountSummary(
  accountId: string,
  account: HorizonAccountSummaryResponse | null,
  ledger: HorizonLatestLedgerResponse,
): NormalizedAccountSummary {
  if (account === null) {
    return {
      exists: false,
      accountId,
      sequence: null,
      lastModifiedLedger: null,
      subentryCount: 0,
      xlmBalance: "0",
      xlmBalanceStroops: "0",
      minimumReserveStroops: "0",
      spendableXlmStroops: "0",
      trustlines: [],
      balances: [],
    };
  }

  const normalizedBalances: NormalizedBalance[] = account.balances.map((b) => {
    const isNative = b.asset_type === "native";
    return {
      assetType: b.asset_type,
      assetCode: isNative ? "XLM" : (b.asset_code ?? b.asset_type),
      assetIssuer: isNative ? null : (b.asset_issuer ?? null),
      balance: b.balance,
      balanceStroops: decimalToStroops(b.balance),
      isAuthorized: b.is_authorized ?? null,
    };
  });

  const nativeBalance = normalizedBalances.find((b) => b.assetType === "native");
  const xlmStroops = BigInt(nativeBalance?.balanceStroops ?? "0");
  const minReserveStroops = computeMinimumReserveStroops(account, ledger.baseReserveInStroops);
  const spendableStroops = xlmStroops > minReserveStroops ? xlmStroops - minReserveStroops : 0n;

  return {
    exists: true,
    accountId: account.id,
    sequence: account.sequence,
    lastModifiedLedger: account.last_modified_ledger,
    subentryCount: account.subentry_count,
    xlmBalance: nativeBalance?.balance ?? "0",
    xlmBalanceStroops: xlmStroops.toString(),
    minimumReserveStroops: minReserveStroops.toString(),
    spendableXlmStroops: spendableStroops.toString(),
    trustlines: normalizedBalances.filter(
      (b) => b.assetType !== "native" && b.assetIssuer !== null,
    ),
    balances: normalizedBalances,
  };
}

interface PredicateEvaluation {
  readonly satisfied: boolean;
  readonly summary: string;
  readonly claimWindow: ClaimWindow;
}

function evaluateSimplePredicate(
  predicate: HorizonClaimantPredicate,
  observedAtMs: number,
  lastModifiedTime: string | undefined,
): PredicateEvaluation {
  const defaultWindow: ClaimWindow = {
    validFrom: null,
    validUntil: null,
    isNotYetValid: false,
    isExpired: false,
  };

  if (predicate.unconditional === true) {
    return { satisfied: true, summary: "Unconditional claim", claimWindow: defaultWindow };
  }

  if (typeof predicate.abs_before === "string") {
    const deadlineMs = Date.parse(predicate.abs_before);
    if (Number.isNaN(deadlineMs)) {
      return {
        satisfied: false,
        summary: `Unparseable expiry timestamp (${predicate.abs_before})`,
        claimWindow: defaultWindow,
      };
    }
    const isExpired = observedAtMs >= deadlineMs;
    return {
      satisfied: !isExpired,
      summary: isExpired
        ? `Expired before ${predicate.abs_before}`
        : `Claimable before ${predicate.abs_before}`,
      claimWindow: {
        validFrom: null,
        validUntil: predicate.abs_before,
        isNotYetValid: false,
        isExpired,
      },
    };
  }

  if (typeof predicate.rel_before === "string" && lastModifiedTime) {
    const relSeconds = Number(predicate.rel_before);
    const createdMs = Date.parse(lastModifiedTime);
    if (Number.isFinite(relSeconds) && !Number.isNaN(createdMs)) {
      const deadlineMs = createdMs + relSeconds * 1000;
      const isExpired = observedAtMs >= deadlineMs;
      const deadlineIso = new Date(deadlineMs).toISOString();
      return {
        satisfied: !isExpired,
        summary: isExpired
          ? `Relative claim window expired at ${deadlineIso}`
          : `Claimable before ${deadlineIso}`,
        claimWindow: {
          validFrom: null,
          validUntil: deadlineIso,
          isNotYetValid: false,
          isExpired,
        },
      };
    }
  }

  if (predicate.not && typeof predicate.not.abs_before === "string") {
    const notBeforeMs = Date.parse(predicate.not.abs_before);
    if (!Number.isNaN(notBeforeMs)) {
      const isNotYetValid = observedAtMs < notBeforeMs;
      return {
        satisfied: !isNotYetValid,
        summary: isNotYetValid
          ? `Not yet valid until ${predicate.not.abs_before}`
          : `Claimable since ${predicate.not.abs_before}`,
        claimWindow: {
          validFrom: predicate.not.abs_before,
          validUntil: null,
          isNotYetValid,
          isExpired: false,
        },
      };
    }
  }

  // Conservatively treat complex/nested predicates as unsatisfied until explicitly supported.
  return {
    satisfied: false,
    summary: "Complex claimant predicate requires manual verification",
    claimWindow: defaultWindow,
  };
}

function deriveIssuerAuthStatus(
  assetRecord: HorizonAssetRecord | null,
  matchingTrustline: NormalizedBalance | undefined,
): IssuerAuthStatus {
  if (assetRecord === null) {
    return "UNKNOWN";
  }
  if (!assetRecord.flags.auth_required) {
    return "NOT_REQUIRED";
  }
  if (matchingTrustline?.isAuthorized === true) {
    return "AUTHORIZED";
  }
  if (matchingTrustline?.isAuthorized === false) {
    return "REVOKED";
  }
  return "REQUIRED_ABSENT";
}

/**
 * Default provider snapshot for Milestone 3 read-only inspection.
 * Member 2 owns live provider infrastructure (Milestone 5+), so provider availability
 * is honestly reported as offline rather than fabricating live inventory or quotes.
 */
export const NO_LIVE_PROVIDER_SNAPSHOT: ProviderAvailabilitySnapshot = {
  available: false,
  providerId: null,
  supportsAsset: false,
  hasSufficientInventory: false,
  minClaimAmountStroops: null,
  maxClaimAmountStroops: null,
  xlmFundingStroops: null,
  quotePolicyVersion: null,
};

export interface NormalizeClaimSnapshotInput {
  readonly accountId: string;
  readonly normalizedAccount: NormalizedAccountSummary;
  readonly claim: HorizonClaimableBalanceRecord;
  readonly assetRecord: HorizonAssetRecord | null;
  readonly ledger: HorizonLatestLedgerResponse;
  readonly isLedgerFresh: boolean;
  readonly provider?: ProviderAvailabilitySnapshot | undefined;
}

export interface NormalizedClaimResult {
  readonly snapshot: ClaimSnapshot;
  readonly rawAmount: string;
  readonly assetCode: string;
  readonly assetIssuer: string;
  readonly sponsor: string | null;
  readonly claimantsCount: number;
  readonly predicateSummary: string;
  readonly validFrom: string | null;
  readonly validUntil: string | null;
}

export function normalizeClaimableBalanceToSnapshot(
  input: NormalizeClaimSnapshotInput,
): NormalizedClaimResult | { readonly unsupportedNativeAsset: true; readonly rawAmount: string } {
  const parsedAsset = parseHorizonAssetString(input.claim.asset);
  if (parsedAsset.isNative || parsedAsset.issuer === null) {
    return { unsupportedNativeAsset: true, rawAmount: input.claim.amount };
  }

  const matchingTrustline = input.normalizedAccount.trustlines.find(
    (t) => t.assetCode === parsedAsset.code && t.assetIssuer === parsedAsset.issuer,
  );

  const matchingClaimant = input.claim.claimants.find((c) => c.destination === input.accountId);
  const observedAtMs = Date.parse(input.ledger.closedAt);
  const predicateEval = matchingClaimant
    ? evaluateSimplePredicate(
        matchingClaimant.predicate,
        Number.isNaN(observedAtMs) ? 0 : observedAtMs,
        input.claim.last_modified_time,
      )
    : {
        satisfied: false,
        summary: "Recipient not listed as a claimant",
        claimWindow: {
          validFrom: null,
          validUntil: null,
          isNotYetValid: false,
          isExpired: false,
        },
      };

  const hasTrustline = matchingTrustline !== undefined;
  const trustlineReserveDelta = hasTrustline ? "0" : String(input.ledger.baseReserveInStroops);
  const estimatedTxFee = String(BigInt(input.ledger.baseFeeInStroops) * ESTIMATED_RECOVERY_OPS);

  const unsupportedFlags: string[] = [];
  if (input.claim.flags?.clawback_enabled || input.assetRecord?.flags.auth_clawback_enabled) {
    unsupportedFlags.push("AUTH_CLAWBACK_ENABLED");
  }

  const unavailableSources: string[] = [];
  if (input.assetRecord === null) {
    unavailableSources.push("asset_issuer_metadata");
  }

  const snapshot: ClaimSnapshot = {
    snapshotId: `${input.ledger.sequence}:${input.claim.id.slice(0, 12)}`,
    observation: {
      network: TESTNET_NETWORK,
      networkPassphrase: input.ledger.networkPassphrase,
      ledgerSequence: input.ledger.sequence,
      observedAt: input.ledger.closedAt,
      isFresh: input.isLedgerFresh,
    },
    balanceId: input.claim.id,
    recipientPublicKey: input.accountId,
    asset: {
      code: parsedAsset.code,
      issuer: parsedAsset.issuer,
    },
    amountStroops: decimalToStroops(input.claim.amount),
    claimStatus: "CLAIMABLE",
    claimWindow: predicateEval.claimWindow,
    claimant: {
      isRecipientListed: matchingClaimant !== undefined,
      predicateSatisfied: predicateEval.satisfied,
      predicateSummary: predicateEval.summary,
    },
    issuerAuthStatus: deriveIssuerAuthStatus(input.assetRecord, matchingTrustline),
    assetFlags: {
      authRequired: input.assetRecord?.flags.auth_required ?? false,
      authRevocable: input.assetRecord?.flags.auth_revocable ?? false,
      authClawbackEnabled: input.assetRecord?.flags.auth_clawback_enabled ?? false,
      unsupportedControlFlags: unsupportedFlags,
    },
    recipientAccount: {
      exists: input.normalizedAccount.exists,
      xlmBalanceStroops: input.normalizedAccount.xlmBalanceStroops,
      minimumReserveStroops: input.normalizedAccount.minimumReserveStroops,
      spendableXlmStroops: input.normalizedAccount.spendableXlmStroops,
      hasRequiredTrustline: hasTrustline,
      estimatedTxFeeStroops: estimatedTxFee,
      trustlineReserveDeltaStroops: trustlineReserveDelta,
    },
    provider: input.provider ?? NO_LIVE_PROVIDER_SNAPSHOT,
    ledgerDataComplete: unavailableSources.length === 0,
    ...(unavailableSources.length > 0 ? { unavailableSources } : {}),
  };

  return {
    snapshot,
    rawAmount: input.claim.amount,
    assetCode: parsedAsset.code,
    assetIssuer: parsedAsset.issuer,
    sponsor: input.claim.sponsor ?? null,
    claimantsCount: input.claim.claimants.length,
    predicateSummary: predicateEval.summary,
    validFrom: predicateEval.claimWindow.validFrom,
    validUntil: predicateEval.claimWindow.validUntil,
  };
}

import { getLedgerFreshnessConfig } from "@/config/env";
import {
  evaluateRecoveryEligibility,
  type EligibilityResult,
  type ProviderAvailabilitySnapshot,
} from "@/domain";
import { StellarAdapterError } from "./errors";
import {
  assertValidEd25519PublicKey,
  createTestnetHorizonClient,
  type HorizonAssetRecord,
  type StellarHorizonClient,
} from "./horizon-client";
import { TESTNET_NETWORK } from "./network";
import {
  normalizeAccountSummary,
  normalizeClaimableBalanceToSnapshot,
  parseHorizonAssetString,
  type NormalizedAccountSummary,
} from "./normalizers";

export const DEFAULT_MAX_LEDGER_AGE_SECONDS = 120;

/**
 * Exact decimal string to integer stroops string (7 decimals, no floating-point).
 */
export function decimalToStroopsString(rawAmount: string): string {
  const trimmed = rawAmount.trim();
  const match = /^(\d+)(?:\.(\d+))?$/.exec(trimmed);
  if (!match) return "0";
  const whole = match[1] ?? "0";
  const frac = (match[2] ?? "").slice(0, 7).padEnd(7, "0");
  return (BigInt(whole) * 10_000_000n + BigInt(frac)).toString();
}

export type RecommendedRecoveryRoute =
  | "DIRECT_CLAIM"
  | "SELF_FUNDED_TRUSTLINE_AND_CLAIM"
  | "PROVIDER_FUNDED_XLM"
  | "UNSUPPORTED_OR_BLOCKED";

export interface InspectedClaimItem {
  readonly balanceId: string;
  readonly assetCode: string;
  readonly assetIssuer: string | null;
  readonly isNativeAsset: boolean;
  readonly rawAmount: string;
  readonly amountStroops: string | null;
  readonly sponsor: string | null;
  readonly claimantsCount: number;
  readonly predicateSummary: string;
  readonly validFrom: string | null;
  readonly validUntil: string | null;
  readonly eligibility: EligibilityResult | null;
  readonly recommendedRoute: RecommendedRecoveryRoute;
  readonly unsupportedReason: string | null;
}

export interface AccountInspectionResponse {
  readonly dataSource: "STELLAR_TESTNET_HORIZON";
  readonly network: typeof TESTNET_NETWORK;
  readonly networkPassphrase: string;
  readonly ledgerSequence: number;
  readonly observedAt: string;
  readonly isLedgerFresh: boolean;
  readonly providerConnected: boolean;
  readonly account: NormalizedAccountSummary;
  readonly claims: readonly InspectedClaimItem[];
  readonly pagination?: {
    readonly limit: number;
    readonly nextCursor: string | null;
    readonly hasMore: boolean;
  };
}

export function checkLedgerFreshness(
  closedAt: string,
  maxAgeSeconds = getLedgerFreshnessConfig().maxLedgerAgeSeconds,
  nowMs = Date.now(),
): boolean {
  const closedMs = Date.parse(closedAt);
  if (Number.isNaN(closedMs)) return false;
  const ageSeconds = (nowMs - closedMs) / 1000;
  return ageSeconds <= maxAgeSeconds;
}

/**
 * Fetches a public Stellar Testnet account and all discoverable claimable balances,
 * normalizes them into pure domain types, and runs the deterministic recovery engine.
 * Strictly read-only — never requests secret keys or signs transactions.
 */
export async function inspectAccountClaims(
  accountId: string,
  options?: {
    readonly client?: StellarHorizonClient | undefined;
    readonly maxLedgerAgeSeconds?: number | undefined;
    readonly limit?: number | undefined;
    readonly cursor?: string | undefined;
    readonly resolveProvider?:
      | ((asset: {
          readonly code: string;
          readonly issuer: string;
          readonly amountStroops: string;
        }) => Promise<ProviderAvailabilitySnapshot>)
      | undefined;
    readonly checkProviderConnected?: (() => Promise<boolean>) | undefined;
  },
): Promise<AccountInspectionResponse> {
  const trimmedAccountId = accountId.trim();
  assertValidEd25519PublicKey(trimmedAccountId);

  const client = options?.client ?? createTestnetHorizonClient();
  const maxAgeSeconds = options?.maxLedgerAgeSeconds ?? DEFAULT_MAX_LEDGER_AGE_SECONDS;

  const limit = Math.max(1, Math.min(options?.limit ?? 25, 100));
  const [ledger, rawAccount, claimPage] = await Promise.all([
    client.fetchLatestLedger(),
    client.fetchAccount(trimmedAccountId),
    client.fetchClaimableBalancesPage
      ? client.fetchClaimableBalancesPage(trimmedAccountId, {
          cursor: options?.cursor,
          limit,
        })
      : client
          .fetchClaimableBalancesForClaimant(trimmedAccountId, limit)
          .then((records) => ({ records, nextCursor: null, hasMore: false })),
  ]);
  const rawClaims = claimPage.records;

  const isLedgerFresh = checkLedgerFreshness(ledger.closedAt, maxAgeSeconds);
  const normalizedAccount = normalizeAccountSummary(trimmedAccountId, rawAccount, ledger);

  // Deduplicate asset metadata lookups for issued assets.
  const uniqueAssetKeys = new Map<string, { code: string; issuer: string }>();
  for (const claim of rawClaims) {
    const parsed = parseHorizonAssetString(claim.asset);
    if (!parsed.isNative && parsed.issuer !== null) {
      const key = `${parsed.code}:${parsed.issuer}`;
      if (!uniqueAssetKeys.has(key)) {
        uniqueAssetKeys.set(key, { code: parsed.code, issuer: parsed.issuer });
      }
    }
  }

  const assetRecords = new Map<string, HorizonAssetRecord | null>();
  await Promise.all(
    Array.from(uniqueAssetKeys.entries()).map(async ([key, asset]) => {
      try {
        const record = await client.fetchAsset(asset.code, asset.issuer);
        assetRecords.set(key, record);
      } catch {
        // Fail closed per asset: missing issuer metadata maps to UNAVAILABLE in engine.
        assetRecords.set(key, null);
      }
    }),
  );

  let anyProviderConnected = false;
  const claims: InspectedClaimItem[] = await Promise.all(
    rawClaims.map(async (claim) => {
      const parsed = parseHorizonAssetString(claim.asset);
      const assetKey = parsed.issuer !== null ? `${parsed.code}:${parsed.issuer}` : null;
      const assetRecord = assetKey !== null ? (assetRecords.get(assetKey) ?? null) : null;

      let providerSnapshot: ProviderAvailabilitySnapshot | undefined;
      if (!parsed.isNative && parsed.issuer !== null && options?.resolveProvider) {
        try {
          providerSnapshot = await options.resolveProvider({
            code: parsed.code,
            issuer: parsed.issuer,
            amountStroops: decimalToStroopsString(claim.amount),
          });
          if (providerSnapshot.available) {
            anyProviderConnected = true;
          }
        } catch {
          providerSnapshot = undefined;
        }
      }

      const normalized = normalizeClaimableBalanceToSnapshot({
        accountId: trimmedAccountId,
        normalizedAccount,
        claim,
        assetRecord,
        ledger,
        isLedgerFresh,
        provider: providerSnapshot,
      });

      if ("unsupportedNativeAsset" in normalized) {
        const isClaimant = claim.claimants.some((c) => c.destination === trimmedAccountId);
        const canDirectClaim = normalizedAccount.exists && isClaimant;
        return {
          balanceId: claim.id,
          assetCode: "XLM",
          assetIssuer: null,
          isNativeAsset: true,
          rawAmount: normalized.rawAmount,
          amountStroops: decimalToStroopsString(normalized.rawAmount),
          sponsor: claim.sponsor ?? null,
          claimantsCount: claim.claimants.length,
          predicateSummary: "Native XLM claimable balance",
          validFrom: null,
          validUntil: null,
          eligibility: null,
          recommendedRoute: canDirectClaim ? "DIRECT_CLAIM" : "UNSUPPORTED_OR_BLOCKED",
          unsupportedReason: canDirectClaim
            ? null
            : "Native XLM claimable balance cannot be claimed directly (account missing or not claimant).",
        };
      }

      const eligibility = evaluateRecoveryEligibility(normalized.snapshot);
      const recommendedRoute: RecommendedRecoveryRoute =
        eligibility.disposition === "ELIGIBLE"
          ? "PROVIDER_FUNDED_XLM"
          : eligibility.reasonCode === "ORDINARY_READY_TO_CLAIM_DIRECTLY"
            ? "DIRECT_CLAIM"
            : eligibility.reasonCode === "ORDINARY_SELF_FUNDED_TRUSTLINE_AVAILABLE"
              ? "SELF_FUNDED_TRUSTLINE_AND_CLAIM"
              : "UNSUPPORTED_OR_BLOCKED";

      return {
        balanceId: claim.id,
        assetCode: normalized.assetCode,
        assetIssuer: normalized.assetIssuer,
        isNativeAsset: false,
        rawAmount: normalized.rawAmount,
        amountStroops: normalized.snapshot.amountStroops,
        sponsor: normalized.sponsor,
        claimantsCount: normalized.claimantsCount,
        predicateSummary: normalized.predicateSummary,
        validFrom: normalized.validFrom,
        validUntil: normalized.validUntil,
        eligibility,
        recommendedRoute,
        unsupportedReason: null,
      };
    }),
  );

  const providerConnected =
    anyProviderConnected ||
    (options?.checkProviderConnected
      ? await options.checkProviderConnected().catch(() => false)
      : false);

  return {
    dataSource: "STELLAR_TESTNET_HORIZON",
    network: TESTNET_NETWORK,
    networkPassphrase: ledger.networkPassphrase,
    ledgerSequence: ledger.sequence,
    observedAt: ledger.closedAt,
    isLedgerFresh,
    providerConnected,
    account: normalizedAccount,
    claims,
    pagination: {
      limit,
      nextCursor: claimPage.nextCursor,
      hasMore: claimPage.hasMore,
    },
  };
}

/**
 * Inspects a single claimable balance ID for a specific Testnet recipient public key.
 */
export async function inspectSingleClaim(
  accountId: string,
  balanceId: string,
  options?: {
    readonly client?: StellarHorizonClient | undefined;
    readonly maxLedgerAgeSeconds?: number | undefined;
  },
): Promise<Omit<AccountInspectionResponse, "claims"> & { readonly claim: InspectedClaimItem }> {
  const trimmedAccountId = accountId.trim();
  const trimmedBalanceId = balanceId.trim();
  assertValidEd25519PublicKey(trimmedAccountId);

  if (!/^[0-9a-fA-F]{8,128}$/.test(trimmedBalanceId)) {
    throw new StellarAdapterError(
      "INVALID_BALANCE_ID",
      `Invalid claimable balance ID format: "${trimmedBalanceId}".`,
    );
  }

  const client = options?.client ?? createTestnetHorizonClient();
  const maxAgeSeconds = options?.maxLedgerAgeSeconds ?? DEFAULT_MAX_LEDGER_AGE_SECONDS;

  const [ledger, rawAccount, rawClaim] = await Promise.all([
    client.fetchLatestLedger(),
    client.fetchAccount(trimmedAccountId),
    client.fetchClaimableBalanceById(trimmedBalanceId),
  ]);

  if (rawClaim === null) {
    throw new StellarAdapterError(
      "CLAIM_NOT_FOUND",
      `Claimable balance "${trimmedBalanceId}" was not found on Stellar Testnet.`,
      { httpStatus: 404 },
    );
  }

  const isLedgerFresh = checkLedgerFreshness(ledger.closedAt, maxAgeSeconds);
  const normalizedAccount = normalizeAccountSummary(trimmedAccountId, rawAccount, ledger);
  const parsed = parseHorizonAssetString(rawClaim.asset);

  let assetRecord: HorizonAssetRecord | null = null;
  if (!parsed.isNative && parsed.issuer !== null) {
    try {
      assetRecord = await client.fetchAsset(parsed.code, parsed.issuer);
    } catch {
      assetRecord = null;
    }
  }

  const normalized = normalizeClaimableBalanceToSnapshot({
    accountId: trimmedAccountId,
    normalizedAccount,
    claim: rawClaim,
    assetRecord,
    ledger,
    isLedgerFresh,
  });

  let claim: InspectedClaimItem;
  if ("unsupportedNativeAsset" in normalized) {
    const isClaimant = rawClaim.claimants.some((c) => c.destination === trimmedAccountId);
    const canDirectClaim = normalizedAccount.exists && isClaimant;
    claim = {
      balanceId: rawClaim.id,
      assetCode: "XLM",
      assetIssuer: null,
      isNativeAsset: true,
      rawAmount: normalized.rawAmount,
      amountStroops: decimalToStroopsString(normalized.rawAmount),
      sponsor: rawClaim.sponsor ?? null,
      claimantsCount: rawClaim.claimants.length,
      predicateSummary: "Native XLM claimable balance",
      validFrom: null,
      validUntil: null,
      eligibility: null,
      recommendedRoute: canDirectClaim ? "DIRECT_CLAIM" : "UNSUPPORTED_OR_BLOCKED",
      unsupportedReason: canDirectClaim
        ? null
        : "Native XLM claimable balance cannot be claimed directly.",
    };
  } else {
    const eligibility = evaluateRecoveryEligibility(normalized.snapshot);
    const recommendedRoute: RecommendedRecoveryRoute =
      eligibility.disposition === "ELIGIBLE"
        ? "PROVIDER_FUNDED_XLM"
        : eligibility.reasonCode === "ORDINARY_READY_TO_CLAIM_DIRECTLY"
          ? "DIRECT_CLAIM"
          : eligibility.reasonCode === "ORDINARY_SELF_FUNDED_TRUSTLINE_AVAILABLE"
            ? "SELF_FUNDED_TRUSTLINE_AND_CLAIM"
            : "UNSUPPORTED_OR_BLOCKED";
    claim = {
      balanceId: rawClaim.id,
      assetCode: normalized.assetCode,
      assetIssuer: normalized.assetIssuer,
      isNativeAsset: false,
      rawAmount: normalized.rawAmount,
      amountStroops: normalized.snapshot.amountStroops,
      sponsor: normalized.sponsor,
      claimantsCount: normalized.claimantsCount,
      predicateSummary: normalized.predicateSummary,
      validFrom: normalized.validFrom,
      validUntil: normalized.validUntil,
      eligibility,
      recommendedRoute,
      unsupportedReason: null,
    };
  }

  return {
    dataSource: "STELLAR_TESTNET_HORIZON",
    network: TESTNET_NETWORK,
    networkPassphrase: ledger.networkPassphrase,
    ledgerSequence: ledger.sequence,
    observedAt: ledger.closedAt,
    isLedgerFresh,
    providerConnected: false,
    account: normalizedAccount,
    claim,
  };
}

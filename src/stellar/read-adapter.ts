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

  const [ledger, rawAccount, rawClaims] = await Promise.all([
    client.fetchLatestLedger(),
    client.fetchAccount(trimmedAccountId),
    client.fetchClaimableBalancesForClaimant(trimmedAccountId, options?.limit ?? 20),
  ]);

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
            amountStroops: String(Math.round(Number(claim.amount) * 1e7)),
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
        return {
          balanceId: claim.id,
          assetCode: "XLM",
          assetIssuer: null,
          isNativeAsset: true,
          rawAmount: normalized.rawAmount,
          amountStroops: null,
          sponsor: claim.sponsor ?? null,
          claimantsCount: claim.claimants.length,
          predicateSummary: "Native XLM claimable balance",
          validFrom: null,
          validUntil: null,
          eligibility: null,
          unsupportedReason:
            "Native XLM claimable balances do not require a trustline and fall outside the MVP issued-asset recovery route.",
        };
      }

      const eligibility = evaluateRecoveryEligibility(normalized.snapshot);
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

  const claim: InspectedClaimItem =
    "unsupportedNativeAsset" in normalized
      ? {
          balanceId: rawClaim.id,
          assetCode: "XLM",
          assetIssuer: null,
          isNativeAsset: true,
          rawAmount: normalized.rawAmount,
          amountStroops: null,
          sponsor: rawClaim.sponsor ?? null,
          claimantsCount: rawClaim.claimants.length,
          predicateSummary: "Native XLM claimable balance",
          validFrom: null,
          validUntil: null,
          eligibility: null,
          unsupportedReason:
            "Native XLM claimable balances do not require a trustline and fall outside the MVP issued-asset recovery route.",
        }
      : {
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
          eligibility: evaluateRecoveryEligibility(normalized.snapshot),
          unsupportedReason: null,
        };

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

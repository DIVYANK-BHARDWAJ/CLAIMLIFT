import { Horizon, StrKey } from "@stellar/stellar-sdk";
import { StellarAdapterError } from "./errors";
import { resolveTestnetConfig, type StellarTestnetConfig } from "./network";

export interface HorizonAccountBalance {
  readonly asset_type: string;
  readonly asset_code?: string | undefined;
  readonly asset_issuer?: string | undefined;
  readonly balance: string;
  readonly limit?: string | undefined;
  readonly is_authorized?: boolean | undefined;
  readonly is_clawback_enabled?: boolean | undefined;
}

export interface HorizonAccountSummaryResponse {
  readonly id: string;
  readonly sequence: string;
  readonly subentry_count: number;
  readonly num_sponsoring: number;
  readonly num_sponsored: number;
  readonly last_modified_ledger: number;
  readonly balances: readonly HorizonAccountBalance[];
}

export interface HorizonClaimantPredicate {
  readonly unconditional?: boolean | undefined;
  readonly abs_before?: string | undefined;
  readonly abs_before_epoch?: string | undefined;
  readonly rel_before?: string | undefined;
  readonly not?: HorizonClaimantPredicate | undefined;
  readonly and?: readonly HorizonClaimantPredicate[] | undefined;
  readonly or?: readonly HorizonClaimantPredicate[] | undefined;
}

export interface HorizonClaimantRecord {
  readonly destination: string;
  readonly predicate: HorizonClaimantPredicate;
}

export interface HorizonClaimableBalanceRecord {
  readonly id: string;
  readonly asset: string;
  readonly amount: string;
  readonly sponsor?: string | undefined;
  readonly last_modified_ledger: number;
  readonly last_modified_time?: string | undefined;
  readonly claimants: readonly HorizonClaimantRecord[];
  readonly flags?: { readonly clawback_enabled?: boolean | undefined } | undefined;
}

export interface HorizonAssetRecord {
  readonly asset_type: string;
  readonly asset_code: string;
  readonly asset_issuer: string;
  readonly flags: {
    readonly auth_required: boolean;
    readonly auth_revocable: boolean;
    readonly auth_immutable: boolean;
    readonly auth_clawback_enabled: boolean;
  };
}

export interface HorizonLatestLedgerResponse {
  readonly sequence: number;
  readonly closedAt: string;
  readonly baseReserveInStroops: number;
  readonly baseFeeInStroops: number;
  readonly networkPassphrase: string;
}

function getHttpStatus(error: unknown): number | undefined {
  if (typeof error !== "object" || error === null) return undefined;
  const record = error as { response?: { status?: unknown } };
  return typeof record.response?.status === "number" ? record.response.status : undefined;
}

function extractHorizonErrorMessage(error: unknown, fallback: string): string {
  if (error instanceof Error && error.message.length > 0) {
    return error.message;
  }
  return fallback;
}

async function withTimeout<T>(promise: Promise<T>, timeoutMs: number, label: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeoutPromise = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      reject(
        new StellarAdapterError(
          "HORIZON_TIMEOUT",
          `Horizon Testnet request timed out after ${timeoutMs}ms (${label}).`,
          { retryable: true },
        ),
      );
    }, timeoutMs);
  });

  try {
    return await Promise.race([promise, timeoutPromise]);
  } finally {
    if (timer !== undefined) {
      clearTimeout(timer);
    }
  }
}

export function assertValidEd25519PublicKey(accountId: string): void {
  if (!StrKey.isValidEd25519PublicKey(accountId)) {
    throw new StellarAdapterError(
      "INVALID_PUBLIC_KEY",
      `Invalid Stellar Ed25519 public key: "${accountId}". Expected a valid G... address.`,
    );
  }
}

export interface StellarHorizonClient {
  readonly config: StellarTestnetConfig;
  fetchLatestLedger(): Promise<HorizonLatestLedgerResponse>;
  fetchAccount(accountId: string): Promise<HorizonAccountSummaryResponse | null>;
  fetchClaimableBalancesForClaimant(
    accountId: string,
    limit?: number,
  ): Promise<readonly HorizonClaimableBalanceRecord[]>;
  fetchClaimableBalanceById(balanceId: string): Promise<HorizonClaimableBalanceRecord | null>;
  fetchAsset(assetCode: string, assetIssuer: string): Promise<HorizonAssetRecord | null>;
}

export function createTestnetHorizonClient(
  configOverrides?: Parameters<typeof resolveTestnetConfig>[0],
): StellarHorizonClient {
  const config = resolveTestnetConfig(configOverrides);
  const server = new Horizon.Server(config.horizonUrl, { allowHttp: false });

  return {
    config,

    async fetchLatestLedger(): Promise<HorizonLatestLedgerResponse> {
      try {
        const root = await withTimeout(
          server.root(),
          config.timeoutMs,
          "fetch root / latest ledger",
        );

        if (root.network_passphrase !== config.networkPassphrase) {
          throw new StellarAdapterError(
            "UNSUPPORTED_NETWORK",
            `Horizon returned unexpected network passphrase "${root.network_passphrase}". Expected Stellar Testnet.`,
          );
        }

        const ledgers = await withTimeout(
          server.ledgers().order("desc").limit(1).call(),
          config.timeoutMs,
          "fetch latest ledger",
        );

        const latest = ledgers.records[0];
        if (!latest) {
          throw new StellarAdapterError(
            "INVALID_HORIZON_RESPONSE",
            "Horizon returned no ledger records.",
            { retryable: true },
          );
        }

        return {
          sequence: latest.sequence,
          closedAt: latest.closed_at,
          baseReserveInStroops: latest.base_reserve_in_stroops,
          baseFeeInStroops: latest.base_fee_in_stroops,
          networkPassphrase: root.network_passphrase,
        };
      } catch (error) {
        if (error instanceof StellarAdapterError) throw error;
        throw new StellarAdapterError(
          "HORIZON_ERROR",
          extractHorizonErrorMessage(error, "Failed to query Stellar Testnet ledger state."),
          { retryable: true, httpStatus: getHttpStatus(error), cause: error },
        );
      }
    },

    async fetchAccount(accountId: string): Promise<HorizonAccountSummaryResponse | null> {
      assertValidEd25519PublicKey(accountId);
      try {
        const account = await withTimeout(
          server.accounts().accountId(accountId).call(),
          config.timeoutMs,
          "fetch account",
        );
        return {
          id: account.id,
          sequence: account.sequence,
          subentry_count: account.subentry_count,
          num_sponsoring: account.num_sponsoring,
          num_sponsored: account.num_sponsored,
          last_modified_ledger: account.last_modified_ledger,
          balances: account.balances.map((b) => ({
            asset_type: b.asset_type,
            asset_code: "asset_code" in b ? b.asset_code : undefined,
            asset_issuer: "asset_issuer" in b ? b.asset_issuer : undefined,
            balance: b.balance,
            limit: "limit" in b ? b.limit : undefined,
            is_authorized: "is_authorized" in b ? b.is_authorized : undefined,
            is_clawback_enabled: "is_clawback_enabled" in b ? b.is_clawback_enabled : undefined,
          })),
        };
      } catch (error) {
        if (error instanceof StellarAdapterError) throw error;
        const status = getHttpStatus(error);
        if (status === 404) {
          return null;
        }
        throw new StellarAdapterError(
          "HORIZON_ERROR",
          extractHorizonErrorMessage(error, "Failed to fetch account from Horizon Testnet."),
          { retryable: true, httpStatus: status, cause: error },
        );
      }
    },

    async fetchClaimableBalancesForClaimant(
      accountId: string,
      limit = 20,
    ): Promise<readonly HorizonClaimableBalanceRecord[]> {
      assertValidEd25519PublicKey(accountId);
      const boundedLimit = Math.max(1, Math.min(limit, 50));
      try {
        const page = await withTimeout(
          server.claimableBalances().claimant(accountId).limit(boundedLimit).call(),
          config.timeoutMs,
          "fetch claimable balances",
        );
        return page.records as unknown as readonly HorizonClaimableBalanceRecord[];
      } catch (error) {
        if (error instanceof StellarAdapterError) throw error;
        throw new StellarAdapterError(
          "HORIZON_ERROR",
          extractHorizonErrorMessage(
            error,
            "Failed to fetch claimable balances from Horizon Testnet.",
          ),
          { retryable: true, httpStatus: getHttpStatus(error), cause: error },
        );
      }
    },

    async fetchClaimableBalanceById(
      balanceId: string,
    ): Promise<HorizonClaimableBalanceRecord | null> {
      try {
        const record = await withTimeout(
          server.claimableBalances().claimableBalance(balanceId).call(),
          config.timeoutMs,
          "fetch claimable balance by id",
        );
        return record as unknown as HorizonClaimableBalanceRecord;
      } catch (error) {
        if (error instanceof StellarAdapterError) throw error;
        const status = getHttpStatus(error);
        if (status === 404) {
          return null;
        }
        throw new StellarAdapterError(
          "HORIZON_ERROR",
          extractHorizonErrorMessage(
            error,
            "Failed to fetch claimable balance from Horizon Testnet.",
          ),
          { retryable: true, httpStatus: status, cause: error },
        );
      }
    },

    async fetchAsset(assetCode: string, assetIssuer: string): Promise<HorizonAssetRecord | null> {
      assertValidEd25519PublicKey(assetIssuer);
      try {
        const page = await withTimeout(
          server.assets().forCode(assetCode).forIssuer(assetIssuer).limit(1).call(),
          config.timeoutMs,
          "fetch asset info",
        );
        const record = page.records[0];
        if (!record) return null;
        return {
          asset_type: record.asset_type,
          asset_code: record.asset_code,
          asset_issuer: record.asset_issuer,
          flags: {
            auth_required: record.flags.auth_required,
            auth_revocable: record.flags.auth_revocable,
            auth_immutable: record.flags.auth_immutable,
            auth_clawback_enabled: record.flags.auth_clawback_enabled,
          },
        };
      } catch (error) {
        if (error instanceof StellarAdapterError) throw error;
        throw new StellarAdapterError(
          "HORIZON_ERROR",
          extractHorizonErrorMessage(error, "Failed to fetch asset metadata from Horizon Testnet."),
          { retryable: true, httpStatus: getHttpStatus(error), cause: error },
        );
      }
    },
  };
}

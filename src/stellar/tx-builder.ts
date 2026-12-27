import {
  Account,
  Asset,
  BASE_FEE,
  Operation,
  StrKey,
  TransactionBuilder,
  type Memo,
} from "@stellar/stellar-sdk";
import { parseStroops, type RecoveryQuote, type StroopsString } from "@/domain";
import { StellarAdapterError } from "./errors";
import { TESTNET_PASSPHRASE } from "./network";

const STROOPS_DECIMALS = 7;

/**
 * Converts a positive integer stroops string into an exact Stellar SDK decimal string
 * (max 7 decimal places, no floating-point arithmetic).
 */
export function stroopsToStellarDecimal(stroops: StroopsString, fieldName = "amount"): string {
  const value = parseStroops(stroops, fieldName);
  if (value <= 0n) {
    throw new StellarAdapterError(
      "TX_BUILD_ERROR",
      `Transaction operation amount "${fieldName}" must be greater than zero stroops.`,
    );
  }
  const padded = value.toString().padStart(STROOPS_DECIMALS + 1, "0");
  const whole = padded.slice(0, padded.length - STROOPS_DECIMALS);
  const frac = padded.slice(padded.length - STROOPS_DECIMALS);
  return `${whole}.${frac}`;
}

export interface RecoveryTxParams {
  readonly networkPassphrase?: string | undefined;
  readonly providerPublicKey: string;
  readonly providerSequence: string;
  readonly recipientPublicKey: string;
  readonly balanceId: string;
  readonly assetCode: string;
  readonly assetIssuer: string;
  readonly xlmFundingStroops: StroopsString;
  readonly providerCompensationStroops: StroopsString;
  readonly baseFeeStroops?: string | undefined;
  readonly minTimeUnix: number;
  readonly maxTimeUnix: number;
}

export interface DecodedRecoveryOperationSummary {
  readonly index: 0 | 1 | 2 | 3;
  readonly type:
    | "PAYMENT_XLM_TO_RECIPIENT"
    | "CHANGE_TRUST"
    | "CLAIM_CLAIMABLE_BALANCE"
    | "PAYMENT_ASSET_TO_PROVIDER";
  readonly source: string;
  readonly summary: string;
}

export interface BuiltRecoveryTransaction {
  readonly xdr: string;
  readonly txHashHex: string;
  readonly networkPassphrase: string;
  readonly sourceAccount: string;
  readonly feeStroops: string;
  readonly minTimeUnix: number;
  readonly maxTimeUnix: number;
  readonly operations: readonly DecodedRecoveryOperationSummary[];
}

function assertValidParams(params: RecoveryTxParams): {
  networkPassphrase: string;
  baseFee: string;
} {
  const networkPassphrase = params.networkPassphrase ?? TESTNET_PASSPHRASE;
  if (networkPassphrase !== TESTNET_PASSPHRASE) {
    throw new StellarAdapterError(
      "UNSUPPORTED_NETWORK",
      "Canonical recovery transactions may only be constructed for Stellar Testnet.",
    );
  }

  if (!StrKey.isValidEd25519PublicKey(params.providerPublicKey)) {
    throw new StellarAdapterError("INVALID_PUBLIC_KEY", "Invalid provider public key.");
  }

  if (!StrKey.isValidEd25519PublicKey(params.recipientPublicKey)) {
    throw new StellarAdapterError("INVALID_PUBLIC_KEY", "Invalid recipient public key.");
  }

  if (params.providerPublicKey === params.recipientPublicKey) {
    throw new StellarAdapterError(
      "TX_BUILD_ERROR",
      "Provider and recipient public keys must be distinct accounts.",
    );
  }

  if (!StrKey.isValidEd25519PublicKey(params.assetIssuer)) {
    throw new StellarAdapterError("INVALID_PUBLIC_KEY", "Invalid asset issuer public key.");
  }

  if (params.assetCode.trim().length === 0 || params.assetCode.length > 12) {
    throw new StellarAdapterError(
      "TX_BUILD_ERROR",
      `Invalid issued asset code "${params.assetCode}". Expected 1–12 characters.`,
    );
  }

  if (!/^[0-9a-fA-F]{8,128}$/.test(params.balanceId)) {
    throw new StellarAdapterError(
      "INVALID_BALANCE_ID",
      `Invalid claimable balance ID "${params.balanceId}".`,
    );
  }

  if (!/^\d+$/.test(params.providerSequence)) {
    throw new StellarAdapterError(
      "TX_BUILD_ERROR",
      `Invalid provider sequence number "${params.providerSequence}".`,
    );
  }

  if (
    !Number.isInteger(params.minTimeUnix) ||
    !Number.isInteger(params.maxTimeUnix) ||
    params.minTimeUnix < 0 ||
    params.maxTimeUnix <= params.minTimeUnix
  ) {
    throw new StellarAdapterError(
      "TX_BUILD_ERROR",
      "Transaction time bounds must be finite integers with maxTimeUnix > minTimeUnix.",
    );
  }

  const baseFee = params.baseFeeStroops ?? BASE_FEE;
  if (!/^\d+$/.test(baseFee) || BigInt(baseFee) < 100n) {
    throw new StellarAdapterError(
      "TX_BUILD_ERROR",
      `Invalid base fee stroops "${baseFee}". Expected integer >= 100.`,
    );
  }

  return { networkPassphrase, baseFee };
}

/**
 * Builds the canonical 4-operation atomic CLAIMLIFT recovery transaction for Stellar Testnet.
 *
 * Exact operation order:
 * 1. Provider transfers the agreed outright XLM amount to the recipient.
 * 2. Recipient establishes the required issued-asset trustline.
 * 3. Recipient claims the exact existing claimable balance.
 * 4. Recipient pays the agreed asset compensation amount to the provider.
 *
 * Outer source account is the provider so the recipient does not require pre-existing
 * spendable XLM to pay transaction fees. No memo or fee-bump envelope is permitted.
 */
export function buildCanonicalRecoveryTransaction(
  params: RecoveryTxParams,
): BuiltRecoveryTransaction {
  const { networkPassphrase, baseFee } = assertValidParams(params);

  const issuedAsset = new Asset(params.assetCode, params.assetIssuer);
  const xlmAmount = stroopsToStellarDecimal(params.xlmFundingStroops, "xlmFundingStroops");
  const compAmount = stroopsToStellarDecimal(
    params.providerCompensationStroops,
    "providerCompensationStroops",
  );

  const sourceAccount = new Account(params.providerPublicKey, params.providerSequence);

  const tx = new TransactionBuilder(sourceAccount, {
    fee: baseFee,
    networkPassphrase,
  })
    .addOperation(
      Operation.payment({
        source: params.providerPublicKey,
        destination: params.recipientPublicKey,
        asset: Asset.native(),
        amount: xlmAmount,
      }),
    )
    .addOperation(
      Operation.changeTrust({
        source: params.recipientPublicKey,
        asset: issuedAsset,
      }),
    )
    .addOperation(
      Operation.claimClaimableBalance({
        source: params.recipientPublicKey,
        balanceId: params.balanceId,
      }),
    )
    .addOperation(
      Operation.payment({
        source: params.recipientPublicKey,
        destination: params.providerPublicKey,
        asset: issuedAsset,
        amount: compAmount,
      }),
    )
    .setTimebounds(params.minTimeUnix, params.maxTimeUnix)
    .build();

  const _memoCheck: Memo = tx.memo;
  void _memoCheck;

  const operations: readonly DecodedRecoveryOperationSummary[] = [
    {
      index: 0,
      type: "PAYMENT_XLM_TO_RECIPIENT",
      source: params.providerPublicKey,
      summary: `Transfer ${xlmAmount} XLM (outright transfer, not reserve sponsorship) to recipient`,
    },
    {
      index: 1,
      type: "CHANGE_TRUST",
      source: params.recipientPublicKey,
      summary: `Establish trustline for ${params.assetCode} (issuer ${params.assetIssuer.slice(0, 6)}...${params.assetIssuer.slice(-6)})`,
    },
    {
      index: 2,
      type: "CLAIM_CLAIMABLE_BALANCE",
      source: params.recipientPublicKey,
      summary: `Claim exact balance ${params.balanceId.slice(0, 8)}...${params.balanceId.slice(-8)}`,
    },
    {
      index: 3,
      type: "PAYMENT_ASSET_TO_PROVIDER",
      source: params.recipientPublicKey,
      summary: `Pay ${compAmount} ${params.assetCode} provider compensation`,
    },
  ];

  return {
    xdr: tx.toXDR(),
    txHashHex: Buffer.from(tx.hash()).toString("hex"),
    networkPassphrase,
    sourceAccount: params.providerPublicKey,
    feeStroops: tx.fee,
    minTimeUnix: params.minTimeUnix,
    maxTimeUnix: params.maxTimeUnix,
    operations,
  };
}

/**
 * Convenience helper to derive canonical transaction parameters directly from a RecoveryQuote.
 */
export function buildRecoveryTxParamsFromQuote(
  quote: RecoveryQuote,
  providerSequence: string,
  options?: {
    readonly minTimeUnix?: number | undefined;
    readonly maxTimeUnix?: number | undefined;
    readonly baseFeeStroops?: string | undefined;
  },
): RecoveryTxParams {
  const minTimeUnix =
    options?.minTimeUnix ?? Math.max(0, Math.floor(Date.parse(quote.createdAt) / 1000) - 30);
  const maxTimeUnix = options?.maxTimeUnix ?? Math.floor(Date.parse(quote.expiresAt) / 1000);

  return {
    networkPassphrase: TESTNET_PASSPHRASE,
    providerPublicKey: quote.providerPublicKey,
    providerSequence,
    recipientPublicKey: quote.recipientPublicKey,
    balanceId: quote.balanceId,
    assetCode: quote.asset.code,
    assetIssuer: quote.asset.issuer,
    xlmFundingStroops: quote.breakdown.xlmFundingStroops,
    providerCompensationStroops: quote.breakdown.providerCompensationStroops,
    baseFeeStroops: options?.baseFeeStroops,
    minTimeUnix,
    maxTimeUnix,
  };
}

export interface SelfRecoveryTxParams {
  readonly networkPassphrase?: string | undefined;
  readonly recipientPublicKey: string;
  readonly recipientSequence: string;
  readonly balanceId: string;
  readonly assetCode: string;
  readonly assetIssuer: string | null;
  readonly isNativeAsset: boolean;
  readonly includeTrustline: boolean;
  readonly baseFeeStroops?: string | undefined;
  readonly timeoutSeconds?: number | undefined;
}

export interface BuiltSelfRecoveryTransaction {
  readonly route: "DIRECT_CLAIM" | "SELF_FUNDED_TRUSTLINE_AND_CLAIM";
  readonly xdr: string;
  readonly txHashHex: string;
  readonly networkPassphrase: string;
  readonly sourceAccount: string;
  readonly feeStroops: string;
  readonly operations: readonly {
    readonly index: number;
    readonly type: "CHANGE_TRUST" | "CLAIM_CLAIMABLE_BALANCE";
    readonly source: string;
    readonly summary: string;
  }[];
}

/**
 * Builds Route A (Direct Claim, 1 op) or Route B (Self-Funded Trustline + Claim, 2 ops)
 * signed solely by the recipient with zero provider fees. Strictly Stellar Testnet only.
 */
export function buildSelfRecoveryTransaction(
  params: SelfRecoveryTxParams,
): BuiltSelfRecoveryTransaction {
  const networkPassphrase = params.networkPassphrase ?? TESTNET_PASSPHRASE;
  if (networkPassphrase !== TESTNET_PASSPHRASE) {
    throw new StellarAdapterError(
      "UNSUPPORTED_NETWORK",
      "Self-recovery transactions may only be constructed for Stellar Testnet.",
    );
  }
  if (!StrKey.isValidEd25519PublicKey(params.recipientPublicKey)) {
    throw new StellarAdapterError("INVALID_PUBLIC_KEY", "Invalid recipient public key.");
  }
  if (!/^\d+$/.test(params.recipientSequence)) {
    throw new StellarAdapterError("TX_BUILD_ERROR", "Invalid recipient sequence number.");
  }
  if (!/^[0-9a-fA-F]{8,128}$/.test(params.balanceId)) {
    throw new StellarAdapterError("INVALID_BALANCE_ID", "Invalid claimable balance ID.");
  }
  if (params.includeTrustline && params.isNativeAsset) {
    throw new StellarAdapterError(
      "TX_BUILD_ERROR",
      "Native XLM does not require a trustline.",
    );
  }
  if (!params.isNativeAsset && (!params.assetIssuer || !StrKey.isValidEd25519PublicKey(params.assetIssuer))) {
    throw new StellarAdapterError("INVALID_PUBLIC_KEY", "Invalid asset issuer public key.");
  }

  const baseFee = params.baseFeeStroops ?? String(BASE_FEE);
  const recipientAccount = new Account(params.recipientPublicKey, params.recipientSequence);
  const builder = new TransactionBuilder(recipientAccount, {
    fee: baseFee,
    networkPassphrase,
  });

  const operations: {
    readonly index: number;
    readonly type: "CHANGE_TRUST" | "CLAIM_CLAIMABLE_BALANCE";
    readonly source: string;
    readonly summary: string;
  }[] = [];

  if (params.includeTrustline && !params.isNativeAsset && params.assetIssuer) {
    const asset = new Asset(params.assetCode, params.assetIssuer);
    builder.addOperation(
      Operation.changeTrust({
        asset,
        source: params.recipientPublicKey,
      }),
    );
    operations.push({
      index: operations.length,
      type: "CHANGE_TRUST",
      source: params.recipientPublicKey,
      summary: `Establish ${params.assetCode} trustline on recipient account`,
    });
  }

  builder.addOperation(
    Operation.claimClaimableBalance({
      balanceId: params.balanceId,
      source: params.recipientPublicKey,
    }),
  );
  operations.push({
    index: operations.length,
    type: "CLAIM_CLAIMABLE_BALANCE",
    source: params.recipientPublicKey,
    summary: `Claim ${params.assetCode} claimable balance`,
  });

  const tx = builder.setTimeout(params.timeoutSeconds ?? 300).build();
  return {
    route: params.includeTrustline ? "SELF_FUNDED_TRUSTLINE_AND_CLAIM" : "DIRECT_CLAIM",
    xdr: tx.toXDR(),
    txHashHex: Buffer.from(tx.hash()).toString("hex"),
    networkPassphrase,
    sourceAccount: params.recipientPublicKey,
    feeStroops: tx.fee,
    operations,
  };
}

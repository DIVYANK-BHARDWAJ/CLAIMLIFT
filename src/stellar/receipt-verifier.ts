import {
  FeeBumpTransaction,
  Horizon,
  Keypair,
  MemoNone,
  TransactionBuilder,
  type Transaction,
} from "@stellar/stellar-sdk";
import { TESTNET_NETWORK, TESTNET_PASSPHRASE, resolveTestnetConfig } from "./network";
import { decimalToStroops } from "./normalizers";

export type IndependentVerificationStatus = "VERIFIED" | "FAILED" | "NOT_FOUND" | "UNVERIFIABLE";

export interface VerifiedOperationDetail {
  readonly index: number;
  readonly expectedType:
    | "PAYMENT_XLM_TO_RECIPIENT"
    | "CHANGE_TRUST"
    | "CLAIM_CLAIMABLE_BALANCE"
    | "PAYMENT_ASSET_TO_PROVIDER";
  readonly actualType: string;
  readonly sourceAccount: string;
  readonly matched: boolean;
  readonly detail: string;
}

export interface IndependentReceiptVerification {
  readonly status: IndependentVerificationStatus;
  readonly network: typeof TESTNET_NETWORK;
  readonly txHash: string;
  readonly verifiedAt: string;
  readonly ledgerSequence: number | null;
  readonly ledgerClosedAt: string | null;
  readonly feeChargedStroops: string | null;
  readonly explorerUrl: string;
  readonly balanceId: string | null;
  readonly assetCode: string | null;
  readonly assetIssuer: string | null;
  readonly recipientPublicKey: string | null;
  readonly providerPublicKey: string | null;
  readonly xlmFundingStroops: string | null;
  readonly providerCompensationStroops: string | null;
  readonly reason: string;
  readonly operationChecks: readonly VerifiedOperationDetail[];
}

export const TX_HASH_HEX_PATTERN = /^[0-9a-fA-F]{64}$/;

export function getStellarTestnetExplorerTxUrl(txHash: string): string {
  return `https://stellar.expert/explorer/testnet/tx/${encodeURIComponent(txHash)}`;
}

function baseResult(
  txHash: string,
  status: IndependentVerificationStatus,
  reason: string,
  verifiedAt: string,
): IndependentReceiptVerification {
  return {
    status,
    network: TESTNET_NETWORK,
    txHash,
    verifiedAt,
    ledgerSequence: null,
    ledgerClosedAt: null,
    feeChargedStroops: null,
    explorerUrl: getStellarTestnetExplorerTxUrl(txHash),
    balanceId: null,
    assetCode: null,
    assetIssuer: null,
    recipientPublicKey: null,
    providerPublicKey: null,
    xlmFundingStroops: null,
    providerCompensationStroops: null,
    reason,
    operationChecks: [],
  };
}

/**
 * Independently retrieves a transaction from Stellar Testnet Horizon by hash,
 * decodes its envelope XDR, and validates whether it matches the canonical
 * 4-operation CLAIMLIFT recovery pattern. Never trusts cached DB receipts alone.
 */
export async function verifyTransactionOnTestnet(
  txHash: string,
  options?: {
    readonly expectedBalanceId?: string | undefined;
    readonly expectedAssetCode?: string | undefined;
    readonly expectedAssetIssuer?: string | undefined;
    readonly expectedXlmFundingStroops?: string | undefined;
    readonly expectedProviderCompensationStroops?: string | undefined;
    readonly horizonUrl?: string | undefined;
  },
): Promise<IndependentReceiptVerification> {
  const normalizedHash = txHash.trim().toLowerCase();
  const verifiedAt = new Date().toISOString();

  if (!TX_HASH_HEX_PATTERN.test(normalizedHash)) {
    return baseResult(
      normalizedHash,
      "UNVERIFIABLE",
      "Invalid transaction hash format. Expected a 64-character hexadecimal string.",
      verifiedAt,
    );
  }

  const config = resolveTestnetConfig(
    options?.horizonUrl ? { horizonUrl: options.horizonUrl } : undefined,
  );
  const server = new Horizon.Server(config.horizonUrl, { allowHttp: false });

  let ledgerTx: {
    hash: string;
    successful: boolean;
    ledger_attr?: number;
    created_at?: string;
    fee_charged?: string | number;
    envelope_xdr?: string;
  };

  try {
    ledgerTx = await server.transactions().transaction(normalizedHash).call();
  } catch (error) {
    const status =
      typeof error === "object" && error !== null
        ? (error as { response?: { status?: unknown } }).response?.status
        : undefined;
    if (status === 404) {
      return baseResult(
        normalizedHash,
        "NOT_FOUND",
        "Transaction hash was not found on Stellar Testnet.",
        verifiedAt,
      );
    }
    return baseResult(
      normalizedHash,
      "UNVERIFIABLE",
      "Unable to retrieve transaction from Stellar Testnet Horizon. Retry later.",
      verifiedAt,
    );
  }

  const ledgerSequence = typeof ledgerTx.ledger_attr === "number" ? ledgerTx.ledger_attr : null;
  const ledgerClosedAt = ledgerTx.created_at ?? null;
  const feeChargedStroops =
    ledgerTx.fee_charged !== undefined ? String(ledgerTx.fee_charged) : null;

  if (!ledgerTx.successful) {
    return {
      ...baseResult(
        normalizedHash,
        "FAILED",
        "Transaction was recorded on Stellar Testnet with failed execution status.",
        verifiedAt,
      ),
      ledgerSequence,
      ledgerClosedAt,
      feeChargedStroops,
    };
  }

  if (!ledgerTx.envelope_xdr) {
    return {
      ...baseResult(
        normalizedHash,
        "UNVERIFIABLE",
        "Horizon did not return envelope_xdr needed for independent verification.",
        verifiedAt,
      ),
      ledgerSequence,
      ledgerClosedAt,
      feeChargedStroops,
    };
  }

  let decoded: Transaction | FeeBumpTransaction;
  try {
    decoded = TransactionBuilder.fromXDR(ledgerTx.envelope_xdr, TESTNET_PASSPHRASE);
  } catch {
    return {
      ...baseResult(
        normalizedHash,
        "UNVERIFIABLE",
        "Failed to decode transaction envelope XDR for Stellar Testnet.",
        verifiedAt,
      ),
      ledgerSequence,
      ledgerClosedAt,
      feeChargedStroops,
    };
  }

  if (decoded instanceof FeeBumpTransaction) {
    return {
      ...baseResult(
        normalizedHash,
        "UNVERIFIABLE",
        "Fee-bump transaction envelopes are outside the canonical CLAIMLIFT recovery format.",
        verifiedAt,
      ),
      ledgerSequence,
      ledgerClosedAt,
      feeChargedStroops,
    };
  }

  if (decoded.memo.type !== MemoNone) {
    return {
      ...baseResult(
        normalizedHash,
        "UNVERIFIABLE",
        "Unexpected memo present on transaction; canonical recovery transactions use no memo.",
        verifiedAt,
      ),
      ledgerSequence,
      ledgerClosedAt,
      feeChargedStroops,
    };
  }

  if (decoded.operations.length !== 4) {
    return {
      ...baseResult(
        normalizedHash,
        "UNVERIFIABLE",
        `Expected 4 canonical recovery operations, found ${decoded.operations.length}.`,
        verifiedAt,
      ),
      ledgerSequence,
      ledgerClosedAt,
      feeChargedStroops,
    };
  }

  const [op0, op1, op2, op3] = decoded.operations;
  const providerPublicKey = decoded.source;
  const op0Ok =
    op0?.type === "payment" &&
    op0.source === providerPublicKey &&
    op0.asset.isNative() &&
    op0.destination !== providerPublicKey;
  const recipientPublicKey = op0?.type === "payment" ? op0.destination : null;
  const xlmFundingStroops = op0?.type === "payment" ? decimalToStroops(op0.amount) : null;

  const op1Ok =
    op1?.type === "changeTrust" &&
    recipientPublicKey !== null &&
    op1.source === recipientPublicKey &&
    "code" in op1.line &&
    "issuer" in op1.line;
  const assetCode = op1?.type === "changeTrust" && "code" in op1.line ? op1.line.code : null;
  const assetIssuer =
    op1?.type === "changeTrust" && "issuer" in op1.line ? (op1.line.issuer ?? null) : null;

  const op2Ok =
    op2?.type === "claimClaimableBalance" &&
    recipientPublicKey !== null &&
    op2.source === recipientPublicKey;
  const balanceId = op2?.type === "claimClaimableBalance" ? op2.balanceId : null;

  const op3Ok =
    op3?.type === "payment" &&
    recipientPublicKey !== null &&
    op3.source === recipientPublicKey &&
    op3.destination === providerPublicKey &&
    !op3.asset.isNative() &&
    op3.asset.code === assetCode &&
    op3.asset.issuer === assetIssuer;
  const providerCompensationStroops = op3?.type === "payment" ? decimalToStroops(op3.amount) : null;

  const operationChecks: VerifiedOperationDetail[] = [
    {
      index: 0,
      expectedType: "PAYMENT_XLM_TO_RECIPIENT",
      actualType: op0?.type ?? "missing",
      sourceAccount: op0?.source ?? "missing",
      matched: op0Ok,
      detail: op0Ok
        ? `Outright transfer of ${xlmFundingStroops ?? "0"} stroops XLM from provider to recipient.`
        : "Operation 0 does not match provider-to-recipient native XLM payment.",
    },
    {
      index: 1,
      expectedType: "CHANGE_TRUST",
      actualType: op1?.type ?? "missing",
      sourceAccount: op1?.source ?? "missing",
      matched: op1Ok,
      detail: op1Ok
        ? `Recipient established trustline for ${assetCode ?? "?"}:${assetIssuer ?? "?"}.`
        : "Operation 1 does not match recipient issued-asset changeTrust.",
    },
    {
      index: 2,
      expectedType: "CLAIM_CLAIMABLE_BALANCE",
      actualType: op2?.type ?? "missing",
      sourceAccount: op2?.source ?? "missing",
      matched: op2Ok,
      detail: op2Ok
        ? `Recipient claimed balance ${balanceId ?? "?"}.`
        : "Operation 2 does not match recipient claimClaimableBalance.",
    },
    {
      index: 3,
      expectedType: "PAYMENT_ASSET_TO_PROVIDER",
      actualType: op3?.type ?? "missing",
      sourceAccount: op3?.source ?? "missing",
      matched: op3Ok,
      detail: op3Ok
        ? `Recipient paid ${providerCompensationStroops ?? "0"} stroops ${assetCode ?? "?"} to provider.`
        : "Operation 3 does not match recipient-to-provider asset compensation.",
    },
  ];

  const allOpsMatch = operationChecks.every((c) => c.matched);
  const expectationMismatch =
    (options?.expectedBalanceId &&
      balanceId?.toLowerCase() !== options.expectedBalanceId.toLowerCase()) ||
    (options?.expectedAssetCode && assetCode !== options.expectedAssetCode) ||
    (options?.expectedAssetIssuer && assetIssuer !== options.expectedAssetIssuer) ||
    (options?.expectedXlmFundingStroops &&
      xlmFundingStroops !== options.expectedXlmFundingStroops) ||
    (options?.expectedProviderCompensationStroops &&
      providerCompensationStroops !== options.expectedProviderCompensationStroops);

  const txHashBytes = decoded.hash();
  const hasValidSigner = (pubKey: string | null): boolean => {
    if (!pubKey) return false;
    try {
      const kp = Keypair.fromPublicKey(pubKey);
      return decoded.signatures.some((decorated) => {
        try {
          return kp.verify(txHashBytes, decorated.signature);
        } catch {
          return false;
        }
      });
    } catch {
      return false;
    }
  };
  const bothSignersVerified =
    hasValidSigner(providerPublicKey) && hasValidSigner(recipientPublicKey);

  if (!allOpsMatch || expectationMismatch || !bothSignersVerified) {
    return {
      status: "UNVERIFIABLE",
      network: TESTNET_NETWORK,
      txHash: normalizedHash,
      verifiedAt,
      ledgerSequence,
      ledgerClosedAt,
      feeChargedStroops,
      explorerUrl: getStellarTestnetExplorerTxUrl(normalizedHash),
      balanceId,
      assetCode,
      assetIssuer,
      recipientPublicKey,
      providerPublicKey,
      xlmFundingStroops,
      providerCompensationStroops,
      reason: expectationMismatch
        ? "Decoded transaction did not match the expected balance ID, asset code, issuer, or amounts."
        : !allOpsMatch
          ? "Decoded transaction did not match all 4 canonical CLAIMLIFT recovery operations."
          : "Decoded transaction is missing a valid cryptographic signature from provider or recipient.",
      operationChecks,
    };
  }

  return {
    status: "VERIFIED",
    network: TESTNET_NETWORK,
    txHash: normalizedHash,
    verifiedAt,
    ledgerSequence,
    ledgerClosedAt,
    feeChargedStroops,
    explorerUrl: getStellarTestnetExplorerTxUrl(normalizedHash),
    balanceId,
    assetCode,
    assetIssuer,
    recipientPublicKey,
    providerPublicKey,
    xlmFundingStroops,
    providerCompensationStroops,
    reason: "All 4 canonical recovery operations verified against the live Stellar Testnet ledger.",
    operationChecks,
  };
}

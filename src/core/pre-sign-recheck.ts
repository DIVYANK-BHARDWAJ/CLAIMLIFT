import type { PrismaClient } from "@prisma/client";
import type { StoredRecoveryAttempt, StoredRecoveryQuote } from "@/core/ports";
import { evaluateRecoveryEligibility } from "@/domain";
import {
  assertTransactionSignedBy,
  checkLedgerFreshness,
  normalizeAccountSummary,
  normalizeClaimableBalanceToSnapshot,
  parseHorizonAssetString,
  TESTNET_PASSPHRASE,
  verifyCanonicalRecoveryTransaction,
  type StellarHorizonClient,
} from "@/stellar";
import { quoteToExpectedTerms } from "./dual-sig-coordinator";
import { CoreOrchestrationError } from "./errors";
import { isQuoteExpired } from "./quote-service";

export interface PreSignRecheckDeps {
  readonly horizonClient: StellarHorizonClient;
  readonly prisma?: PrismaClient | undefined;
  readonly providerSignerPublicKey: string;
  readonly maxLedgerAgeSeconds?: number | undefined;
  readonly now?: (() => Date) | undefined;
}

/**
 * Reusable pre-sign validation service executed immediately before provider co-signing.
 * Re-reads fresh Stellar Testnet ledger state, PostgreSQL provider/reservation state,
 * and cryptographically verifies the canonical 4-op transaction and recipient signature.
 */
export async function verifyPreSignConditions(
  deps: PreSignRecheckDeps,
  input: {
    readonly attempt: StoredRecoveryAttempt;
    readonly quote: StoredRecoveryQuote;
  },
): Promise<void> {
  const now = (deps.now ?? (() => new Date()))();
  const { attempt, quote } = input;

  // 1-4. Attempt, quote, expiry & recipient binding
  if (attempt.status !== "RECIPIENT_SIGNED") {
    throw new CoreOrchestrationError(
      "PROVIDER_RECHECK_FAILED",
      `Attempt must be in RECIPIENT_SIGNED state before provider co-signing (current: ${attempt.status}).`,
      { httpStatus: 409 },
    );
  }

  if (quote.status !== "ACCEPTED") {
    throw new CoreOrchestrationError(
      "QUOTE_NOT_ACTIVE",
      `Quote "${quote.quoteId}" has status "${quote.status}" and cannot be signed.`,
      { httpStatus: 409 },
    );
  }

  if (isQuoteExpired(quote, now)) {
    throw new CoreOrchestrationError(
      "QUOTE_EXPIRED",
      `Quote "${quote.quoteId}" expired at ${quote.expiresAt}.`,
      { httpStatus: 409 },
    );
  }

  if (
    attempt.recipientPublicKey !== quote.recipientPublicKey ||
    attempt.balanceId.toLowerCase() !== quote.balanceId.toLowerCase() ||
    attempt.asset.code !== quote.asset.code ||
    attempt.asset.issuer !== quote.asset.issuer
  ) {
    throw new CoreOrchestrationError(
      "PROVIDER_RECHECK_FAILED",
      "Attempt bindings do not match the accepted quote.",
      { httpStatus: 409 },
    );
  }

  // 5. Network check
  if (attempt.network !== "TESTNET" || quote.network !== "TESTNET") {
    throw new CoreOrchestrationError(
      "SIGNING_POLICY_REJECTED",
      "Provider signing is strictly restricted to Stellar Testnet.",
      { httpStatus: 400 },
    );
  }

  // 18-24. Cryptographic TX body & recipient signature check
  if (!attempt.recipientSignedTxXdr || !attempt.expectedTxHash) {
    throw new CoreOrchestrationError(
      "SIGNING_POLICY_REJECTED",
      "Attempt is missing recipient-signed XDR or expected transaction hash.",
      { httpStatus: 409 },
    );
  }

  if (deps.providerSignerPublicKey !== quote.providerPublicKey) {
    throw new CoreOrchestrationError(
      "SIGNING_POLICY_REJECTED",
      "Provider signer public key does not match quote provider.",
      { httpStatus: 409 },
    );
  }

  let verifiedTx;
  try {
    verifiedTx = verifyCanonicalRecoveryTransaction(
      attempt.recipientSignedTxXdr,
      quoteToExpectedTerms(quote),
    );
  } catch (err) {
    throw new CoreOrchestrationError(
      "SIGNING_POLICY_REJECTED",
      err instanceof Error ? err.message : "Transaction failed canonical 4-op verification.",
      { httpStatus: 400 },
    );
  }

  if (verifiedTx.txHashHex !== attempt.expectedTxHash) {
    throw new CoreOrchestrationError(
      "SIGNING_POLICY_REJECTED",
      "Transaction body hash does not match the drafted transaction.",
      { httpStatus: 400 },
    );
  }

  try {
    assertTransactionSignedBy(
      attempt.recipientSignedTxXdr,
      quote.recipientPublicKey,
      TESTNET_PASSPHRASE,
    );
  } catch {
    throw new CoreOrchestrationError(
      "SIGNING_POLICY_REJECTED",
      "Transaction is missing a valid recipient signature.",
      { httpStatus: 400 },
    );
  }

  // 6-14. Fresh Horizon Testnet ledger recheck
  let ledger;
  let rawAccount;
  let rawClaim;
  let rawProviderAccount;
  try {
    [ledger, rawAccount, rawClaim, rawProviderAccount] = await Promise.all([
      deps.horizonClient.fetchLatestLedger(),
      deps.horizonClient.fetchAccount(attempt.recipientPublicKey),
      deps.horizonClient.fetchClaimableBalanceById(attempt.balanceId),
      deps.horizonClient.fetchAccount(quote.providerPublicKey).catch(() => null),
    ]);
  } catch (err) {
    throw new CoreOrchestrationError(
      "LEDGER_UNAVAILABLE",
      "Unable to re-read fresh Stellar Testnet ledger state before provider signing.",
      { httpStatus: 503, retryable: true, cause: err },
    );
  }

  if (ledger.networkPassphrase !== TESTNET_PASSPHRASE) {
    throw new CoreOrchestrationError(
      "SIGNING_POLICY_REJECTED",
      "Horizon returned an unexpected network passphrase.",
      { httpStatus: 400 },
    );
  }

  const isFresh = checkLedgerFreshness(ledger.closedAt, deps.maxLedgerAgeSeconds, now.getTime());
  if (!isFresh) {
    throw new CoreOrchestrationError(
      "LEDGER_STALE",
      "Stellar Testnet ledger data is stale; refusing to co-sign.",
      { httpStatus: 503, retryable: true },
    );
  }

  if (!rawClaim) {
    throw new CoreOrchestrationError(
      "CLAIM_ALREADY_CLAIMED",
      "Claimable balance no longer exists on Stellar Testnet (already claimed or removed).",
      { httpStatus: 409 },
    );
  }

  const parsedAsset = parseHorizonAssetString(rawClaim.asset);
  if (
    parsedAsset.isNative ||
    parsedAsset.code !== quote.asset.code ||
    parsedAsset.issuer !== quote.asset.issuer
  ) {
    throw new CoreOrchestrationError(
      "CLAIM_CHANGED",
      "On-ledger claimable balance asset or issuer no longer matches the quote.",
      { httpStatus: 409 },
    );
  }

  let assetRecord = null;
  try {
    assetRecord = await deps.horizonClient.fetchAsset(parsedAsset.code, parsedAsset.issuer);
  } catch {
    assetRecord = null;
  }

  const normalizedAccount = normalizeAccountSummary(attempt.recipientPublicKey, rawAccount, ledger);
  const normalizedClaim = normalizeClaimableBalanceToSnapshot({
    accountId: attempt.recipientPublicKey,
    normalizedAccount,
    claim: rawClaim,
    assetRecord,
    ledger,
    isLedgerFresh: true,
    provider: {
      available: true,
      providerId: quote.providerId,
      supportsAsset: true,
      hasSufficientInventory: true,
      minClaimAmountStroops: null,
      maxClaimAmountStroops: null,
      xlmFundingStroops: quote.breakdown.xlmFundingStroops,
      quotePolicyVersion: quote.policyVersion,
    },
  });

  if ("unsupportedNativeAsset" in normalizedClaim) {
    throw new CoreOrchestrationError("CLAIM_CHANGED", "Claimable balance resolved to native XLM.", {
      httpStatus: 409,
    });
  }

  if (!normalizedClaim.snapshot.recipientAccount.exists) {
    throw new CoreOrchestrationError(
      "TRUSTLINE_STATE_CHANGED",
      "Recipient account no longer exists on Stellar Testnet.",
      { httpStatus: 409 },
    );
  }

  if (normalizedClaim.snapshot.recipientAccount.hasRequiredTrustline) {
    throw new CoreOrchestrationError(
      "TRUSTLINE_STATE_CHANGED",
      "Recipient already holds the target trustline; provider-funded route is no longer required.",
      { httpStatus: 409 },
    );
  }

  const eligibility = evaluateRecoveryEligibility(normalizedClaim.snapshot);
  if (eligibility.disposition !== "ELIGIBLE" || !eligibility.providerFundedRoutePermitted) {
    throw new CoreOrchestrationError(
      "CLAIM_CHANGED",
      `Claim is no longer eligible for provider-funded recovery (${eligibility.reasonCode}).`,
      { httpStatus: 409 },
    );
  }

  if (rawProviderAccount && rawProviderAccount.id === quote.providerPublicKey) {
    const providerTrustline = rawProviderAccount.balances.find(
      (b) => b.asset_code === quote.asset.code && b.asset_issuer === quote.asset.issuer,
    );
    if (!providerTrustline || providerTrustline.is_authorized === false) {
      throw new CoreOrchestrationError(
        "PROVIDER_RECHECK_FAILED",
        "Provider no longer holds an authorized on-chain trustline for the quoted asset.",
        { httpStatus: 409 },
      );
    }
  }

  // 15-17. Database provider, inventory, and reservation recheck
  if (deps.prisma) {
    const provider = await deps.prisma.provider.findUnique({
      where: { id: quote.providerId },
    });
    if (!provider || provider.status !== "ACTIVE" || provider.network !== "TESTNET") {
      throw new CoreOrchestrationError(
        "PROVIDER_UNAVAILABLE",
        "Recovery provider is no longer active.",
        { httpStatus: 503 },
      );
    }

    const dynamicSupportCount = await deps.prisma.providerAssetSupport.count({
      where: { providerId: provider.id },
    });
    if (dynamicSupportCount > 0) {
      const activeSupport = await deps.prisma.providerAssetSupport.findFirst({
        where: {
          providerId: provider.id,
          enabled: true,
          trustlineStatus: "VERIFIED",
          trustlineAuthorized: true,
          asset: {
            network: "TESTNET",
            assetCode: quote.asset.code,
            assetIssuer: quote.asset.issuer,
            verificationStatus: "VERIFIED",
            riskClassification: { not: "REJECTED" },
          },
        },
        select: { id: true },
      });
      if (!activeSupport) {
        throw new CoreOrchestrationError(
          "ASSET_UNSUPPORTED",
          "Quoted asset is no longer enabled in ProviderAssetSupport.",
          { httpStatus: 409 },
        );
      }
    }

    const reservation = await deps.prisma.inventoryReservation.findUnique({
      where: { quoteId: quote.quoteId },
      include: { inventory: true },
    });

    if (!reservation) {
      throw new CoreOrchestrationError(
        "INVENTORY_RESERVATION_FAILED",
        "No active inventory reservation exists for this quote.",
        { httpStatus: 409 },
      );
    }

    if (reservation.status !== "RESERVED") {
      throw new CoreOrchestrationError(
        "INVENTORY_RESERVATION_EXPIRED",
        `Inventory reservation is "${reservation.status}" and cannot be used for signing.`,
        { httpStatus: 409 },
      );
    }

    if (now.getTime() >= reservation.expiresAt.getTime()) {
      throw new CoreOrchestrationError(
        "INVENTORY_RESERVATION_EXPIRED",
        "Inventory reservation has expired.",
        { httpStatus: 409 },
      );
    }

    if (reservation.inventory.status !== "ACTIVE") {
      throw new CoreOrchestrationError(
        "INVENTORY_PAUSED",
        "Provider inventory is no longer active.",
        { httpStatus: 503 },
      );
    }

    const needed = BigInt(quote.breakdown.xlmFundingStroops);
    if (
      reservation.amountStroops < needed ||
      reservation.inventory.reservedAmountStroops < needed
    ) {
      throw new CoreOrchestrationError(
        "INVENTORY_INSUFFICIENT",
        "Reserved provider inventory is insufficient for this settlement.",
        { httpStatus: 409 },
      );
    }
  }
}

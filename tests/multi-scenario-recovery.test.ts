import { Keypair, TransactionBuilder } from "@stellar/stellar-sdk";
import { describe, expect, it, vi } from "vitest";
import { createRecoveryOrchestrator } from "@/core";
import { createInMemoryDevStores } from "@/core/dev-adapters/in-memory-stores";
import type { StoredRecoveryAttempt, StoredRecoveryQuote } from "@/core/ports";
import { evaluateRecoveryEligibility, type ClaimSnapshot } from "@/domain";
import {
  assertTransactionSignedBy,
  buildCanonicalRecoveryTransaction,
  TESTNET_PASSPHRASE,
  verifyCanonicalRecoveryTransaction,
} from "@/stellar";

const PROVIDER = Keypair.random();
const RECIPIENT_A = Keypair.random();
const RECIPIENT_B = Keypair.random();
const ISSUER_TLIFT = Keypair.random();
const ISSUER_USDC = Keypair.random();
const BALANCE_A = "00000000" + "11".repeat(32);
const BALANCE_B = "00000000" + "22".repeat(32);

function makeSnapshot(overrides?: {
  recipientPublicKey?: string;
  balanceId?: string;
  assetCode?: string;
  assetIssuer?: string;
  amountStroops?: string;
  claimStatus?: ClaimSnapshot["claimStatus"];
  isExpired?: boolean;
  hasRequiredTrustline?: boolean;
  spendableXlmStroops?: string;
  xlmBalanceStroops?: string;
  providerAvailable?: boolean;
  hasSufficientInventory?: boolean;
  supportsAsset?: boolean;
}): ClaimSnapshot {
  return {
    snapshotId: `snap_${overrides?.balanceId?.slice(-6) ?? "default"}`,
    balanceId: overrides?.balanceId ?? BALANCE_A,
    recipientPublicKey: overrides?.recipientPublicKey ?? RECIPIENT_A.publicKey(),
    asset: {
      code: overrides?.assetCode ?? "TLIFT",
      issuer: overrides?.assetIssuer ?? ISSUER_TLIFT.publicKey(),
    },
    amountStroops: overrides?.amountStroops ?? "1000000000",
    claimStatus: overrides?.claimStatus ?? "CLAIMABLE",
    claimWindow: {
      validFrom: null,
      validUntil: overrides?.isExpired ? "2020-01-01T00:00:00.000Z" : null,
      isNotYetValid: false,
      isExpired: overrides?.isExpired ?? false,
    },
    claimant: {
      isRecipientListed: true,
      predicateSatisfied: true,
      predicateSummary: "Unconditional claim",
    },
    issuerAuthStatus: "NOT_REQUIRED",
    assetFlags: {
      authRequired: false,
      authRevocable: false,
      authClawbackEnabled: false,
      unsupportedControlFlags: [],
    },
    recipientAccount: {
      exists: true,
      xlmBalanceStroops: overrides?.xlmBalanceStroops ?? "12000000",
      minimumReserveStroops: "10000000",
      spendableXlmStroops: overrides?.spendableXlmStroops ?? "2000000",
      hasRequiredTrustline: overrides?.hasRequiredTrustline ?? false,
      estimatedTxFeeStroops: "400",
      trustlineReserveDeltaStroops: "5000000",
    },
    provider: {
      available: overrides?.providerAvailable ?? true,
      providerId: "prov_multi_test",
      supportsAsset: overrides?.supportsAsset ?? true,
      hasSufficientInventory: overrides?.hasSufficientInventory ?? true,
      minClaimAmountStroops: "1000000",
      maxClaimAmountStroops: "100000000000",
      xlmFundingStroops: "5500000",
      quotePolicyVersion: "claimlift-policy-v2.0.0",
    },
    observation: {
      network: "TESTNET",
      networkPassphrase: TESTNET_PASSPHRASE,
      ledgerSequence: 6466397,
      observedAt: new Date().toISOString(),
      isFresh: true,
    },
    ledgerDataComplete: true,
  };
}

describe("Multi-scenario deterministic recovery matrix", () => {
  it("classifies multiple recipients, balances, and supported issued assets accurately", () => {
    const tliftClaim = evaluateRecoveryEligibility(
      makeSnapshot({
        recipientPublicKey: RECIPIENT_A.publicKey(),
        balanceId: BALANCE_A,
        assetCode: "TLIFT",
        assetIssuer: ISSUER_TLIFT.publicKey(),
      }),
    );
    expect(tliftClaim.disposition).toBe("ELIGIBLE");
    expect(tliftClaim.providerFundedRoutePermitted).toBe(true);

    const usdcClaim = evaluateRecoveryEligibility(
      makeSnapshot({
        recipientPublicKey: RECIPIENT_B.publicKey(),
        balanceId: BALANCE_B,
        assetCode: "USDC",
        assetIssuer: ISSUER_USDC.publicKey(),
        amountStroops: "2500000000",
      }),
    );
    expect(usdcClaim.disposition).toBe("ELIGIBLE");
    expect(usdcClaim.providerFundedRoutePermitted).toBe(true);
  });

  it("classifies sufficient XLM and existing trustline as ORDINARY", () => {
    const funded = evaluateRecoveryEligibility(
      makeSnapshot({ xlmBalanceStroops: "100000000", spendableXlmStroops: "90000000" }),
    );
    expect(funded.disposition).toBe("ORDINARY");
    expect(funded.providerFundedRoutePermitted).toBe(false);

    const hasTrustline = evaluateRecoveryEligibility(makeSnapshot({ hasRequiredTrustline: true }));
    expect(hasTrustline.disposition).toBe("ORDINARY");
    expect(hasTrustline.providerFundedRoutePermitted).toBe(false);
  });

  it("classifies expired and already-claimed balances as BLOCKED", () => {
    const expired = evaluateRecoveryEligibility(makeSnapshot({ isExpired: true }));
    expect(expired.disposition).toBe("BLOCKED");
    expect(expired.providerFundedRoutePermitted).toBe(false);

    const claimed = evaluateRecoveryEligibility(makeSnapshot({ claimStatus: "ALREADY_CLAIMED" }));
    expect(claimed.disposition).toBe("BLOCKED");
    expect(claimed.providerFundedRoutePermitted).toBe(false);
  });

  it("classifies offline provider or insufficient inventory as UNAVAILABLE", () => {
    const offline = evaluateRecoveryEligibility(makeSnapshot({ providerAvailable: false }));
    expect(offline.disposition).toBe("UNAVAILABLE");
    expect(offline.providerFundedRoutePermitted).toBe(false);

    const emptyInventory = evaluateRecoveryEligibility(
      makeSnapshot({ hasSufficientInventory: false }),
    );
    expect(emptyInventory.disposition).toBe("UNAVAILABLE");
    expect(emptyInventory.providerFundedRoutePermitted).toBe(false);
  });

  it("rejects malformed XDR, missing recipient signature, and invalid provider signature", () => {
    expect(() =>
      verifyCanonicalRecoveryTransaction("NOT_VALID_XDR!!!", {
        providerPublicKey: PROVIDER.publicKey(),
        recipientPublicKey: RECIPIENT_A.publicKey(),
        balanceId: BALANCE_A,
        assetCode: "TLIFT",
        assetIssuer: ISSUER_TLIFT.publicKey(),
        xlmFundingStroops: "5500000",
        providerCompensationStroops: "1100000",
      }),
    ).toThrow(/Failed to decode transaction XDR/i);

    const nowSec = Math.floor(Date.now() / 1000);
    const built = buildCanonicalRecoveryTransaction({
      networkPassphrase: TESTNET_PASSPHRASE,
      providerPublicKey: PROVIDER.publicKey(),
      providerSequence: "50",
      recipientPublicKey: RECIPIENT_A.publicKey(),
      balanceId: BALANCE_A,
      assetCode: "TLIFT",
      assetIssuer: ISSUER_TLIFT.publicKey(),
      xlmFundingStroops: "5500000",
      providerCompensationStroops: "1100000",
      minTimeUnix: nowSec - 10,
      maxTimeUnix: nowSec + 120,
    });

    // Missing recipient signature
    const providerOnlyTx = TransactionBuilder.fromXDR(built.xdr, TESTNET_PASSPHRASE);
    providerOnlyTx.sign(PROVIDER);
    expect(() =>
      assertTransactionSignedBy(
        providerOnlyTx.toXDR(),
        RECIPIENT_A.publicKey(),
        TESTNET_PASSPHRASE,
      ),
    ).toThrow(/missing a valid signature/i);

    // Invalid provider signature (signed by wrong keypair)
    const wrongProviderTx = TransactionBuilder.fromXDR(built.xdr, TESTNET_PASSPHRASE);
    wrongProviderTx.sign(RECIPIENT_A);
    wrongProviderTx.sign(Keypair.random());
    expect(() =>
      assertTransactionSignedBy(wrongProviderTx.toXDR(), PROVIDER.publicKey(), TESTNET_PASSPHRASE),
    ).toThrow(/missing a valid signature/i);
  });

  it("handles broadcast timeout by moving to UNKNOWN and enqueueing reconciliation", async () => {
    const nowSec = Math.floor(Date.now() / 1000);
    const built = buildCanonicalRecoveryTransaction({
      networkPassphrase: TESTNET_PASSPHRASE,
      providerPublicKey: PROVIDER.publicKey(),
      providerSequence: "51",
      recipientPublicKey: RECIPIENT_A.publicKey(),
      balanceId: BALANCE_A,
      assetCode: "TLIFT",
      assetIssuer: ISSUER_TLIFT.publicKey(),
      xlmFundingStroops: "5500000",
      providerCompensationStroops: "1100000",
      minTimeUnix: nowSec - 10,
      maxTimeUnix: nowSec + 120,
    });
    const tx = TransactionBuilder.fromXDR(built.xdr, TESTNET_PASSPHRASE);
    tx.sign(RECIPIENT_A);
    tx.sign(PROVIDER);
    const dualSignedXdr = tx.toXDR();

    const now = new Date();
    const quote: StoredRecoveryQuote = {
      quoteId: "q_timeout_multi",
      sessionId: "sess_timeout_multi",
      status: "ACCEPTED",
      network: "TESTNET",
      providerId: "prov_multi_test",
      providerPublicKey: PROVIDER.publicKey(),
      recipientPublicKey: RECIPIENT_A.publicKey(),
      balanceId: BALANCE_A,
      asset: { code: "TLIFT", issuer: ISSUER_TLIFT.publicKey() },
      breakdown: {
        grossClaimAmountStroops: "1000000000",
        xlmFundingStroops: "5500000",
        fundingMechanism: "OUTRIGHT_XLM_TRANSFER",
        providerCompensationStroops: "1100000",
        platformFeeStroops: "0",
        estimatedNetworkFeeStroops: "400",
        trustlineReserveDeltaStroops: "5000000",
        expectedNetAssetAmountStroops: "998900000",
        expectedRemainingSpendableXlmStroops: "499600",
      },
      policyVersion: "claimlift-policy-v2.0.0",
      createdAt: now.toISOString(),
      expiresAt: new Date(now.getTime() + 120_000).toISOString(),
    };

    const { quoteRepo, attemptRepo, receiptRepo, idempotencyStore, leaseStore } =
      createInMemoryDevStores();
    await quoteRepo.create(quote);
    const attempt: StoredRecoveryAttempt = {
      attemptId: "att_timeout_multi",
      sessionId: quote.sessionId,
      idempotencyKey: "idem_timeout_multi",
      requestBodyDigest: "digest_timeout_multi",
      network: "TESTNET",
      recipientPublicKey: quote.recipientPublicKey,
      balanceId: quote.balanceId,
      asset: quote.asset,
      status: "PROVIDER_SIGNED",
      quoteId: quote.quoteId,
      txBodyHash: built.txHashHex,
      expectedTxHash: built.txHashHex,
      draftTxXdr: built.xdr,
      recipientSignedTxXdr: dualSignedXdr,
      signedTxXdr: dualSignedXdr,
      ledgerSequence: null,
      lastErrorCode: null,
      reconciliationAttempts: 0,
      createdAt: now.toISOString(),
      updatedAt: now.toISOString(),
      history: [],
    };
    await attemptRepo.save(attempt);

    const onEnqueueReconciliation = vi.fn(async () => undefined);
    const orchestrator = createRecoveryOrchestrator({
      quotes: quoteRepo,
      attempts: attemptRepo,
      receipts: receiptRepo,
      idempotency: idempotencyStore,
      leases: leaseStore,
      providerCatalog: { getQuoteOfferForClaim: async () => null },
      providerSigner: {
        getPublicKey: async () => PROVIDER.publicKey(),
        signVerifiedTransaction: async () => dualSignedXdr,
      },
      submitter: {
        submitTransaction: async () => ({
          outcome: "TIMEOUT",
          txHash: built.txHashHex,
          ledgerSequence: null,
          errorMessage: "Horizon timeout",
        }),
        lookupTransactionByHash: async () => ({
          found: false,
          successful: false,
          txHash: built.txHashHex,
          ledgerSequence: null,
          envelopeXdr: null,
          feeChargedStroops: null,
        }),
      },
      horizonClient: {} as never,
      onEnqueueReconciliation,
    });

    const res = await orchestrator.submitAttempt(attempt.attemptId);
    expect(res.attempt.status).toBe("UNKNOWN");
    expect(res.receipt).toBeNull();
    expect(onEnqueueReconciliation).toHaveBeenCalledWith(attempt.attemptId, built.txHashHex);
  });
});

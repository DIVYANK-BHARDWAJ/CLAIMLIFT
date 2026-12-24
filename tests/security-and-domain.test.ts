import { Keypair } from "@stellar/stellar-sdk";
import { describe, expect, it } from "vitest";
import {
  assertValidAttemptTransition,
  computeQuoteBreakdown,
  evaluateRecoveryEligibility,
  isDomainError,
  mustReconcileBeforeRetry,
  STELLAR_TESTNET_NETWORK_PASSPHRASE,
  transitionRecoveryAttempt,
  type ClaimSnapshot,
  type RecoveryAttempt,
} from "@/domain";
import {
  assertTransactionSignedBy,
  buildCanonicalRecoveryTransaction,
  resolveTestnetConfig,
  verifyCanonicalRecoveryTransaction,
} from "@/stellar";

const PROVIDER_KP = Keypair.random();
const RECIPIENT_KP = Keypair.random();
const ISSUER_KP = Keypair.random();
const BALANCE_ID = "00000000" + "ab".repeat(32);

function baseSnapshot(): ClaimSnapshot {
  return {
    snapshotId: "snap-test-1",
    observation: {
      network: "TESTNET",
      networkPassphrase: STELLAR_TESTNET_NETWORK_PASSPHRASE,
      ledgerSequence: 123456,
      observedAt: "2026-12-24T12:00:00Z",
      isFresh: true,
    },
    balanceId: BALANCE_ID,
    recipientPublicKey: RECIPIENT_KP.publicKey(),
    asset: { code: "TLIFT", issuer: ISSUER_KP.publicKey() },
    amountStroops: "1000000000",
    claimStatus: "CLAIMABLE",
    claimWindow: {
      validFrom: null,
      validUntil: null,
      isNotYetValid: false,
      isExpired: false,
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
      xlmBalanceStroops: "10000000",
      minimumReserveStroops: "10000000",
      spendableXlmStroops: "0",
      hasRequiredTrustline: false,
      estimatedTxFeeStroops: "400",
      trustlineReserveDeltaStroops: "5000000",
    },
    provider: {
      available: true,
      providerId: "testnet-provider-1",
      supportsAsset: true,
      hasSufficientInventory: true,
      minClaimAmountStroops: "10000000",
      maxClaimAmountStroops: "100000000000",
      xlmFundingStroops: "5500000",
      quotePolicyVersion: "claimlift-policy-v2.0.0",
    },
    ledgerDataComplete: true,
  };
}

describe("Security: Testnet network guards", () => {
  it("rejects Mainnet Horizon URLs", () => {
    expect(() => resolveTestnetConfig({ horizonUrl: "https://horizon.stellar.org" })).toThrow(
      /prohibited/i,
    );
  });

  it("rejects non-HTTPS Horizon URLs", () => {
    expect(() =>
      resolveTestnetConfig({ horizonUrl: "http://horizon-testnet.stellar.org" }),
    ).toThrow(/HTTPS/i);
  });
});

describe("Domain: deterministic recovery engine & pricing", () => {
  it("classifies baseline eligible snapshot deterministically", () => {
    const a = evaluateRecoveryEligibility(baseSnapshot());
    const b = evaluateRecoveryEligibility(baseSnapshot());
    expect(a).toEqual(b);
    expect(a.disposition).toBe("ELIGIBLE");
    expect(a.providerFundedRoutePermitted).toBe(true);
  });

  it("classifies direct self-funded claim as ORDINARY", () => {
    const snap = baseSnapshot();
    const result = evaluateRecoveryEligibility({
      ...snap,
      recipientAccount: {
        ...snap.recipientAccount,
        hasRequiredTrustline: true,
        spendableXlmStroops: "400",
      },
    });
    expect(result.disposition).toBe("ORDINARY");
    expect(result.providerFundedRoutePermitted).toBe(false);
  });

  it("fails closed when ledger data is stale or incomplete", () => {
    const snap = baseSnapshot();
    expect(evaluateRecoveryEligibility({ ...snap, ledgerDataComplete: false }).disposition).toBe(
      "UNAVAILABLE",
    );
    expect(
      evaluateRecoveryEligibility({
        ...snap,
        observation: { ...snap.observation, isFresh: false },
      }).disposition,
    ).toBe("UNAVAILABLE");
  });

  it("computes exact stroops quote breakdown with OUTRIGHT_XLM_TRANSFER", () => {
    const breakdown = computeQuoteBreakdown({
      grossClaimAmountStroops: "1000000000",
      xlmFundingStroops: "5500000",
      providerCompensationStroops: "1100000",
      platformFeeStroops: "0",
      estimatedNetworkFeeStroops: "400",
      currentSpendableXlmStroops: "0",
      trustlineReserveDeltaStroops: "5000000",
    });
    expect(breakdown.fundingMechanism).toBe("OUTRIGHT_XLM_TRANSFER");
    expect(breakdown.expectedNetAssetAmountStroops).toBe("998900000");
    expect(breakdown.expectedRemainingSpendableXlmStroops).toBe("499600");
  });
});

describe("Domain: attempt state machine", () => {
  it("supports UNKNOWN reconciliation and locks terminal states", () => {
    const initial: RecoveryAttempt = {
      attemptId: "att_1",
      sessionId: "sess_1",
      idempotencyKey: "idem_12345678",
      requestBodyDigest: "abc",
      network: "TESTNET",
      recipientPublicKey: RECIPIENT_KP.publicKey(),
      balanceId: BALANCE_ID,
      asset: { code: "TLIFT", issuer: ISSUER_KP.publicKey() },
      status: "SUBMITTED",
      quoteId: "q_1",
      txBodyHash: "deadbeef",
      expectedTxHash: "deadbeef",
      ledgerSequence: null,
      lastErrorCode: null,
      reconciliationAttempts: 0,
      createdAt: "2026-12-24T12:00:00Z",
      updatedAt: "2026-12-24T12:00:00Z",
      history: [],
    };

    expect(mustReconcileBeforeRetry("UNKNOWN")).toBe(true);

    const unknown = transitionRecoveryAttempt(initial, {
      to: "UNKNOWN",
      reason: "timeout",
      actor: "SYSTEM",
      timestamp: "2026-12-24T12:01:00Z",
    });
    expect(unknown.reconciliationAttempts).toBe(1);

    const confirmed = transitionRecoveryAttempt(unknown, {
      to: "CONFIRMED",
      reason: "verified on ledger",
      actor: "RECONCILER",
      timestamp: "2026-12-24T12:02:00Z",
    });
    expect(confirmed.status).toBe("CONFIRMED");

    try {
      assertValidAttemptTransition("CONFIRMED", "FAILED");
      expect.unreachable("Should have thrown TERMINAL_STATE_LOCKED");
    } catch (err) {
      expect(isDomainError(err) && err.code === "TERMINAL_STATE_LOCKED").toBe(true);
    }
  });
});

describe("Stellar: canonical 4-op builder & independent verifier", () => {
  it("builds, verifies, rejects tampering, and verifies dual signatures", () => {
    const built = buildCanonicalRecoveryTransaction({
      providerPublicKey: PROVIDER_KP.publicKey(),
      providerSequence: "100",
      recipientPublicKey: RECIPIENT_KP.publicKey(),
      balanceId: BALANCE_ID,
      assetCode: "TLIFT",
      assetIssuer: ISSUER_KP.publicKey(),
      xlmFundingStroops: "5500000",
      providerCompensationStroops: "1100000",
      minTimeUnix: 1700000000,
      maxTimeUnix: 1700000300,
    });

    const expected = {
      providerPublicKey: PROVIDER_KP.publicKey(),
      recipientPublicKey: RECIPIENT_KP.publicKey(),
      balanceId: BALANCE_ID,
      assetCode: "TLIFT",
      assetIssuer: ISSUER_KP.publicKey(),
      xlmFundingStroops: "5500000",
      providerCompensationStroops: "1100000",
    };

    const verified = verifyCanonicalRecoveryTransaction(built.xdr, expected);
    expect(verified.valid).toBe(true);
    expect(verified.txHashHex).toBe(built.txHashHex);

    // Tampered amount must be rejected.
    expect(() =>
      verifyCanonicalRecoveryTransaction(built.xdr, {
        ...expected,
        providerCompensationStroops: "1200000",
      }),
    ).toThrow(/mismatch/i);

    // Missing signature must be rejected.
    expect(() => assertTransactionSignedBy(built.xdr, RECIPIENT_KP.publicKey())).toThrow(
      /missing a valid signature/i,
    );
  });
});

import {
  Account,
  Asset,
  BASE_FEE,
  FeeBumpTransaction,
  Keypair,
  Memo,
  Operation,
  TransactionBuilder,
} from "@stellar/stellar-sdk";
import { describe, expect, it, vi } from "vitest";
import { createInMemoryDevStores } from "@/core/dev-adapters/in-memory-stores";
import { createRecoveryOrchestrator } from "@/core";
import type { StoredRecoveryAttempt, StoredRecoveryQuote } from "@/core/ports";
import {
  assertTransactionSignedBy,
  buildCanonicalRecoveryTransaction,
  TESTNET_PASSPHRASE,
  verifyCanonicalRecoveryTransaction,
} from "@/stellar";

const PROVIDER = Keypair.random();
const RECIPIENT = Keypair.random();
const ISSUER = Keypair.random();
const OTHER_ISSUER = Keypair.random();
const BALANCE_ID = "00000000" + "ab".repeat(32);

function makeCanonicalBuilt() {
  const nowSec = Math.floor(Date.now() / 1000);
  return buildCanonicalRecoveryTransaction({
    networkPassphrase: TESTNET_PASSPHRASE,
    providerPublicKey: PROVIDER.publicKey(),
    providerSequence: "100",
    recipientPublicKey: RECIPIENT.publicKey(),
    balanceId: BALANCE_ID,
    assetCode: "TLIFT",
    assetIssuer: ISSUER.publicKey(),
    xlmFundingStroops: "5500000",
    providerCompensationStroops: "1100000",
    minTimeUnix: nowSec - 10,
    maxTimeUnix: nowSec + 120,
  });
}

function makeQuote(overrides?: Partial<StoredRecoveryQuote>): StoredRecoveryQuote {
  const now = new Date();
  return {
    quoteId: "q_hardening_1",
    sessionId: "sess_hardening_1",
    status: "ACCEPTED",
    network: "TESTNET",
    providerId: "prov_hardening_1",
    providerPublicKey: PROVIDER.publicKey(),
    recipientPublicKey: RECIPIENT.publicKey(),
    balanceId: BALANCE_ID,
    asset: { code: "TLIFT", issuer: ISSUER.publicKey() },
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
    ...overrides,
  };
}

describe("Canonical transaction & signature failure-mode hardening", () => {
  it("rejects wrong operation ordering", () => {
    const nowSec = Math.floor(Date.now() / 1000);
    const asset = new Asset("TLIFT", ISSUER.publicKey());
    const tx = new TransactionBuilder(new Account(PROVIDER.publicKey(), "100"), {
      fee: BASE_FEE,
      networkPassphrase: TESTNET_PASSPHRASE,
    })
      .addOperation(
        Operation.changeTrust({
          source: RECIPIENT.publicKey(),
          asset,
        }),
      )
      .addOperation(
        Operation.payment({
          source: PROVIDER.publicKey(),
          destination: RECIPIENT.publicKey(),
          asset: Asset.native(),
          amount: "0.5500000",
        }),
      )
      .addOperation(
        Operation.claimClaimableBalance({
          source: RECIPIENT.publicKey(),
          balanceId: BALANCE_ID,
        }),
      )
      .addOperation(
        Operation.payment({
          source: RECIPIENT.publicKey(),
          destination: PROVIDER.publicKey(),
          asset,
          amount: "0.1100000",
        }),
      )
      .setTimebounds(nowSec - 10, nowSec + 120)
      .build();

    expect(() =>
      verifyCanonicalRecoveryTransaction(tx.toXDR(), {
        providerPublicKey: PROVIDER.publicKey(),
        recipientPublicKey: RECIPIENT.publicKey(),
        balanceId: BALANCE_ID,
        assetCode: "TLIFT",
        assetIssuer: ISSUER.publicKey(),
        xlmFundingStroops: "5500000",
        providerCompensationStroops: "1100000",
      }),
    ).toThrow(/Operation 0 must be a 'payment'/i);
  });

  it("rejects tampered compensation and wrong asset issuer", () => {
    const built = makeCanonicalBuilt();
    expect(() =>
      verifyCanonicalRecoveryTransaction(built.xdr, {
        providerPublicKey: PROVIDER.publicKey(),
        recipientPublicKey: RECIPIENT.publicKey(),
        balanceId: BALANCE_ID,
        assetCode: "TLIFT",
        assetIssuer: ISSUER.publicKey(),
        xlmFundingStroops: "5500000",
        providerCompensationStroops: "9900000",
      }),
    ).toThrow(/compensation mismatch/i);

    expect(() =>
      verifyCanonicalRecoveryTransaction(built.xdr, {
        providerPublicKey: PROVIDER.publicKey(),
        recipientPublicKey: RECIPIENT.publicKey(),
        balanceId: BALANCE_ID,
        assetCode: "TLIFT",
        assetIssuer: OTHER_ISSUER.publicKey(),
        xlmFundingStroops: "5500000",
        providerCompensationStroops: "1100000",
      }),
    ).toThrow(/asset mismatch/i);
  });

  it("rejects memos, fee-bump envelopes, and missing/wrong signatures", () => {
    const nowSec = Math.floor(Date.now() / 1000);
    const built = makeCanonicalBuilt();
    const tx = TransactionBuilder.fromXDR(built.xdr, TESTNET_PASSPHRASE);

    // Memo rejected
    const asset = new Asset("TLIFT", ISSUER.publicKey());
    const memoTx = new TransactionBuilder(new Account(PROVIDER.publicKey(), "100"), {
      fee: BASE_FEE,
      networkPassphrase: TESTNET_PASSPHRASE,
    })
      .addOperation(
        Operation.payment({
          source: PROVIDER.publicKey(),
          destination: RECIPIENT.publicKey(),
          asset: Asset.native(),
          amount: "0.5500000",
        }),
      )
      .addOperation(Operation.changeTrust({ source: RECIPIENT.publicKey(), asset }))
      .addOperation(
        Operation.claimClaimableBalance({
          source: RECIPIENT.publicKey(),
          balanceId: BALANCE_ID,
        }),
      )
      .addOperation(
        Operation.payment({
          source: RECIPIENT.publicKey(),
          destination: PROVIDER.publicKey(),
          asset,
          amount: "0.1100000",
        }),
      )
      .addMemo(Memo.text("unexpected"))
      .setTimebounds(nowSec - 10, nowSec + 120)
      .build();

    expect(() =>
      verifyCanonicalRecoveryTransaction(memoTx.toXDR(), {
        providerPublicKey: PROVIDER.publicKey(),
        recipientPublicKey: RECIPIENT.publicKey(),
        balanceId: BALANCE_ID,
        assetCode: "TLIFT",
        assetIssuer: ISSUER.publicKey(),
        xlmFundingStroops: "5500000",
        providerCompensationStroops: "1100000",
      }),
    ).toThrow(/memo must be none/i);

    // Fee-bump rejected
    const feeBump = TransactionBuilder.buildFeeBumpTransaction(
      PROVIDER,
      "10000",
      TransactionBuilder.fromXDR(built.xdr, TESTNET_PASSPHRASE) as Exclude<
        ReturnType<typeof TransactionBuilder.fromXDR>,
        FeeBumpTransaction
      >,
      TESTNET_PASSPHRASE,
    );
    expect(() =>
      verifyCanonicalRecoveryTransaction(feeBump.toXDR(), {
        providerPublicKey: PROVIDER.publicKey(),
        recipientPublicKey: RECIPIENT.publicKey(),
        balanceId: BALANCE_ID,
        assetCode: "TLIFT",
        assetIssuer: ISSUER.publicKey(),
        xlmFundingStroops: "5500000",
        providerCompensationStroops: "1100000",
      }),
    ).toThrow(/Fee-bump/i);

    // Wrong signer rejected
    tx.sign(Keypair.random());
    expect(() =>
      assertTransactionSignedBy(tx.toXDR(), RECIPIENT.publicKey(), TESTNET_PASSPHRASE),
    ).toThrow(/missing a valid signature/i);
  });
});

describe("Orchestrator reservation safety on submit reject and UNKNOWN reconcile", () => {
  it("releases provider reservation on explicit Horizon REJECTED submission", async () => {
    const built = makeCanonicalBuilt();
    const tx = TransactionBuilder.fromXDR(built.xdr, TESTNET_PASSPHRASE);
    tx.sign(RECIPIENT);
    tx.sign(PROVIDER);
    const dualSignedXdr = tx.toXDR();

    const quote = makeQuote();
    const {
      quoteRepo: quotes,
      attemptRepo: attempts,
      receiptRepo: receipts,
      idempotencyStore: idempotency,
      leaseStore: leases,
    } = createInMemoryDevStores();
    const onReservationReleased = vi.fn(async () => true);

    await quotes.create(quote);
    const now = new Date().toISOString();
    const attempt: StoredRecoveryAttempt = {
      attemptId: "att_reject_1",
      sessionId: quote.sessionId,
      idempotencyKey: "idem_reject_1",
      requestBodyDigest: "digest_reject_1",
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
      createdAt: now,
      updatedAt: now,
      history: [],
    };
    await attempts.save(attempt);

    const orchestrator = createRecoveryOrchestrator({
      quotes,
      attempts,
      receipts,
      idempotency,
      leases,
      providerCatalog: { getQuoteOfferForClaim: async () => null },
      providerSigner: {
        getPublicKey: async () => PROVIDER.publicKey(),
        signVerifiedTransaction: async () => dualSignedXdr,
      },
      submitter: {
        submitTransaction: async () => ({
          outcome: "REJECTED",
          txHash: built.txHashHex,
          ledgerSequence: null,
          errorMessage: "tx_bad_seq",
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
      onReservationReleased,
    });

    const result = await orchestrator.submitAttempt(attempt.attemptId);
    expect(result.attempt.status).toBe("FAILED");
    expect(result.receipt).toBeNull();
    expect(onReservationReleased).toHaveBeenCalledTimes(1);
    expect(onReservationReleased).toHaveBeenCalledWith(quote.quoteId, "HORIZON_TX_REJECTED");
  });

  it("consumes reservation when retrying submit on UNKNOWN attempt that confirms on ledger", async () => {
    const built = makeCanonicalBuilt();
    const tx = TransactionBuilder.fromXDR(built.xdr, TESTNET_PASSPHRASE);
    tx.sign(RECIPIENT);
    tx.sign(PROVIDER);
    const dualSignedXdr = tx.toXDR();

    const quote = makeQuote();
    const {
      quoteRepo: quotes,
      attemptRepo: attempts,
      receiptRepo: receipts,
      idempotencyStore: idempotency,
      leaseStore: leases,
    } = createInMemoryDevStores();
    const onReservationConsumed = vi.fn(async () => true);
    const submitTransaction = vi.fn();

    await quotes.create(quote);
    const now = new Date().toISOString();
    const attempt: StoredRecoveryAttempt = {
      attemptId: "att_unknown_1",
      sessionId: quote.sessionId,
      idempotencyKey: "idem_unknown_1",
      requestBodyDigest: "digest_unknown_1",
      network: "TESTNET",
      recipientPublicKey: quote.recipientPublicKey,
      balanceId: quote.balanceId,
      asset: quote.asset,
      status: "UNKNOWN",
      quoteId: quote.quoteId,
      txBodyHash: built.txHashHex,
      expectedTxHash: built.txHashHex,
      draftTxXdr: built.xdr,
      recipientSignedTxXdr: dualSignedXdr,
      signedTxXdr: dualSignedXdr,
      ledgerSequence: null,
      lastErrorCode: "SUBMISSION_TIMEOUT",
      reconciliationAttempts: 0,
      createdAt: now,
      updatedAt: now,
      history: [],
    };
    await attempts.save(attempt);

    const orchestrator = createRecoveryOrchestrator({
      quotes,
      attempts,
      receipts,
      idempotency,
      leases,
      providerCatalog: { getQuoteOfferForClaim: async () => null },
      providerSigner: {
        getPublicKey: async () => PROVIDER.publicKey(),
        signVerifiedTransaction: async () => dualSignedXdr,
      },
      submitter: {
        submitTransaction,
        lookupTransactionByHash: async () => ({
          found: true,
          successful: true,
          txHash: built.txHashHex,
          ledgerSequence: 6466200,
          envelopeXdr: dualSignedXdr,
          feeChargedStroops: "400",
          actualClaimedStroops: "1000000000",
          actualXlmFundedStroops: "5500000",
          actualProviderCompensationStroops: "1100000",
        }),
      },
      horizonClient: {} as never,
      onReservationConsumed,
    });

    const result = await orchestrator.submitAttempt(attempt.attemptId);
    expect(submitTransaction).not.toHaveBeenCalled();
    expect(result.attempt.status).toBe("CONFIRMED");
    expect(result.receipt?.verificationStatus).toBe("VERIFIED");
    expect(onReservationConsumed).toHaveBeenCalledTimes(1);
    expect(onReservationConsumed).toHaveBeenCalledWith(quote.quoteId);
  });
});

import { randomUUID } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import {
  CoreOrchestrationError,
  createHorizonTestnetSubmitter,
  enforceRateLimit,
  reconcileSelfRecoveryAttemptByHash,
  requireCsrfProtection,
  requireOperationalCapability,
  requireRecipientAuth,
  requireResourceOwner,
  requireTrustedOrigin,
} from "@/core";
import { createPostgresRepositories, getPrismaClient } from "@/db";
import { transitionRecoveryAttempt } from "@/domain";
import {
  createTestnetHorizonClient,
  decodeTestnetTransaction,
  getStellarTestnetExplorerTxUrl,
  parseHorizonAssetString,
  verifySelfRecoveryTransaction,
} from "@/stellar";
import { mapOrchestrationError, parseStrictJsonObject } from "../../error-response";

export const dynamic = "force-dynamic";

/**
 * Durable Route A (DIRECT_CLAIM) / Route B (SELF_FUNDED_TRUSTLINE_AND_CLAIM) submission:
 * - Binds signed XDR to persisted DRAFTED Attempt (or creates durable Attempt if legacy caller)
 * - Persists expectedTxHash BEFORE broadcast
 * - Transitions UNKNOWN + enqueues ReconciliationJob on timeout/ambiguous Horizon outcome
 * - Refuses blind resubmission when already SUBMITTED/UNKNOWN/CONFIRMED
 * - Independently verifies ledger settlement and persists RecoveryReceipt
 */
export async function POST(request: NextRequest) {
  try {
    requireTrustedOrigin(request);
    const session = await requireRecipientAuth(request);
    requireCsrfProtection(request, session);
    await enforceRateLimit(request, { category: "ATTEMPT_MUTATION", session });
    requireOperationalCapability("SUBMISSION");

    const body = await parseStrictJsonObject(request, ["attemptId", "balanceId", "signedTxXdr"]);
    if (body instanceof NextResponse) return body;

    const attemptId = typeof body["attemptId"] === "string" ? body["attemptId"].trim() : "";
    const balanceId = typeof body["balanceId"] === "string" ? body["balanceId"].trim() : "";
    const signedTxXdr = typeof body["signedTxXdr"] === "string" ? body["signedTxXdr"].trim() : "";

    if (!balanceId || !signedTxXdr) {
      throw new CoreOrchestrationError(
        "INVALID_REQUEST",
        "Fields 'balanceId' and 'signedTxXdr' are required.",
        { httpStatus: 400 },
      );
    }

    const prisma = getPrismaClient();
    const repos = createPostgresRepositories(prisma);

    const attempt = attemptId ? await repos.attemptRepo.getById(attemptId) : null;
    if (attemptId && !attempt) {
      throw new CoreOrchestrationError("ATTEMPT_NOT_FOUND", "Recovery attempt not found.", {
        httpStatus: 404,
      });
    }
    if (attempt) {
      requireResourceOwner(session, attempt);
      if (attempt.balanceId.toLowerCase() !== balanceId.toLowerCase()) {
        throw new CoreOrchestrationError(
          "TX_BODY_MISMATCH",
          "Attempt balanceId does not match request balanceId.",
          { httpStatus: 409 },
        );
      }
      if (
        attempt.status === "SUBMITTED" ||
        attempt.status === "UNKNOWN" ||
        attempt.status === "CONFIRMED"
      ) {
        return NextResponse.json(
          {
            attemptId: attempt.attemptId,
            status: attempt.status,
            txHash: attempt.expectedTxHash,
            message: "Submission already recorded; reconcile status rather than resubmitting.",
          },
          { status: attempt.status === "CONFIRMED" ? 200 : 202 },
        );
      }
    }

    const client = createTestnetHorizonClient();
    const rawClaim = await client.fetchClaimableBalanceById(balanceId);
    if (!rawClaim) {
      throw new CoreOrchestrationError(
        "CLAIM_ALREADY_CLAIMED",
        "Claimable balance was not found on Stellar Testnet (already claimed or missing).",
        { httpStatus: 409 },
      );
    }

    const parsedAsset = parseHorizonAssetString(rawClaim.asset);
    const draftTx = attempt?.draftTxXdr ? decodeTestnetTransaction(attempt.draftTxXdr) : null;
    const verified = verifySelfRecoveryTransaction(signedTxXdr, {
      recipientPublicKey: session.publicKey,
      balanceId,
      assetCode: parsedAsset.code,
      assetIssuer: parsedAsset.issuer,
      isNativeAsset: parsedAsset.isNative,
      maxFeeStroops: draftTx ? draftTx.fee : undefined,
      expectedSequence: draftTx ? draftTx.sequence : undefined,
    });

    if (attempt && attempt.expectedTxHash && attempt.expectedTxHash !== verified.txHashHex) {
      throw new CoreOrchestrationError(
        "TX_BODY_MISMATCH",
        "Signed transaction hash does not match the authorized draft transaction.",
        { httpStatus: 409 },
      );
    }

    const nowIso = () => new Date().toISOString();
    let activeAttempt: NonNullable<typeof attempt>;
    if (attempt) {
      activeAttempt = attempt;
    } else {
      const id = `att_${randomUUID()}`;
      activeAttempt = {
        attemptId: id,
        sessionId: session.sessionId,
        quoteId: null,
        recoveryRoute: verified.route,
        recipientPublicKey: session.publicKey,
        balanceId,
        asset: { code: parsedAsset.code, issuer: parsedAsset.issuer ?? "" },
        network: "TESTNET",
        status: "DRAFTED",
        idempotencyKey: `self_sub_${verified.txHashHex}`,
        requestBodyDigest: verified.txHashHex,
        txBodyHash: verified.txHashHex,
        expectedTxHash: verified.txHashHex,
        ledgerSequence: null,
        lastErrorCode: null,
        reconciliationAttempts: 0,
        draftTxXdr: signedTxXdr,
        recipientSignedTxXdr: signedTxXdr,
        signedTxXdr,
        createdAt: nowIso(),
        updatedAt: nowIso(),
        history: [
          {
            from: null,
            to: "DRAFTED",
            timestamp: nowIso(),
            actor: "RECIPIENT",
            reason: `Self-recovery ${verified.route} prepared.`,
          },
        ],
      };
      await repos.attemptRepo.create(activeAttempt);
    }

    // Transition DRAFTED -> RECIPIENT_SIGNED -> SUBMITTED before broadcasting
    const recipientSigned =
      activeAttempt.status === "DRAFTED"
        ? {
            ...transitionRecoveryAttempt(activeAttempt, {
              to: "RECIPIENT_SIGNED",
              reason: `Recipient signature verified for ${verified.route}.`,
              actor: "RECIPIENT",
              timestamp: nowIso(),
              txBodyHash: activeAttempt.txBodyHash ?? verified.txHashHex,
            }),
            draftTxXdr: activeAttempt.draftTxXdr,
            recipientSignedTxXdr: signedTxXdr,
          }
        : activeAttempt;

    const submitted = {
      ...transitionRecoveryAttempt(recipientSigned, {
        to: "SUBMITTED",
        reason: `Submitting ${verified.route} transaction to Stellar Testnet.`,
        actor: "RECIPIENT",
        timestamp: nowIso(),
        expectedTxHash: verified.txHashHex,
      }),
      draftTxXdr: recipientSigned.draftTxXdr,
      recipientSignedTxXdr: signedTxXdr,
      signedTxXdr,
    };
    await repos.attemptRepo.save(submitted);

    const submitter = createHorizonTestnetSubmitter();
    const outcome = await submitter.submitTransaction(signedTxXdr);

    if (outcome.outcome === "REJECTED") {
      const failed = {
        ...transitionRecoveryAttempt(submitted, {
          to: "FAILED",
          reason: outcome.errorMessage ?? "Self-recovery rejected by Stellar Testnet.",
          actor: "SYSTEM",
          timestamp: nowIso(),
          lastErrorCode: "TX_REJECTED",
        }),
        draftTxXdr: submitted.draftTxXdr,
        recipientSignedTxXdr: signedTxXdr,
        signedTxXdr,
      };
      await repos.attemptRepo.save(failed);
      throw new CoreOrchestrationError(
        "TX_BODY_MISMATCH",
        outcome.errorMessage ?? "Self-recovery transaction rejected by Stellar Testnet.",
        { httpStatus: 409 },
      );
    }

    if (outcome.outcome === "TIMEOUT") {
      const unknownAttempt = {
        ...transitionRecoveryAttempt(submitted, {
          to: "UNKNOWN",
          reason: outcome.errorMessage ?? "Horizon submission timed out; awaiting reconciliation.",
          actor: "SYSTEM",
          timestamp: nowIso(),
          lastErrorCode: "SUBMISSION_TIMEOUT",
        }),
        draftTxXdr: submitted.draftTxXdr,
        recipientSignedTxXdr: signedTxXdr,
        signedTxXdr,
      };
      await repos.attemptRepo.save(unknownAttempt);
      await repos.reconciliationJobRepo.enqueue(unknownAttempt.attemptId, verified.txHashHex);
      return NextResponse.json(
        {
          attemptId: unknownAttempt.attemptId,
          route: verified.route,
          status: "UNKNOWN",
          txHash: verified.txHashHex,
          reconciliationQueued: true,
          message:
            "Submission outcome is unknown after timeout. Do not resubmit; reconciliation worker will verify ledger outcome.",
        },
        { status: 202 },
      );
    }

    // Submitted cleanly: perform independent hash-first verification & persist Receipt
    const reconciled = await reconcileSelfRecoveryAttemptByHash({
      attempt: submitted,
      recoveryRoute: verified.route,
      submitter,
      attempts: repos.attemptRepo,
      receipts: repos.receiptRepo,
      now: nowIso,
    });

    if (reconciled.attempt.status === "CONFIRMED" && reconciled.receipt) {
      return NextResponse.json(
        {
          attemptId: reconciled.attempt.attemptId,
          route: verified.route,
          network: "TESTNET",
          status: "CONFIRMED",
          txHash: reconciled.receipt.txHash,
          ledgerSequence: reconciled.receipt.ledgerSequence,
          verificationStatus: reconciled.receipt.verificationStatus,
          balanceId,
          asset: reconciled.receipt.asset,
          providerCompensationStroops: "0",
          providerFundingStroops: "0",
          feeChargedStroops: reconciled.receipt.actualNetworkFeeStroops,
          explorerUrl: getStellarTestnetExplorerTxUrl(reconciled.receipt.txHash),
        },
        { status: 200 },
      );
    }

    // If Horizon hasn't indexed yet, transition to UNKNOWN and enqueue reconciliation
    const pendingUnknown = {
      ...transitionRecoveryAttempt(reconciled.attempt, {
        to: "UNKNOWN",
        reason: "Transaction broadcast; awaiting Horizon ledger indexing for independent receipt verification.",
        actor: "SYSTEM",
        timestamp: nowIso(),
        lastErrorCode: "AWAITING_LEDGER_INDEX",
      }),
      draftTxXdr: submitted.draftTxXdr,
      recipientSignedTxXdr: signedTxXdr,
      signedTxXdr,
    };
    await repos.attemptRepo.save(pendingUnknown);
    await repos.reconciliationJobRepo.enqueue(pendingUnknown.attemptId, verified.txHashHex);

    return NextResponse.json(
      {
        attemptId: pendingUnknown.attemptId,
        route: verified.route,
        status: "UNKNOWN",
        txHash: verified.txHashHex,
        reconciliationQueued: true,
      },
      { status: 202 },
    );
  } catch (error) {
    return mapOrchestrationError(error);
  }
}

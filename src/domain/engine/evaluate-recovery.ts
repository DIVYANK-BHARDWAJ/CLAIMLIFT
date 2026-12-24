import { formatStroops } from "@/domain/pricing";
import type { ClaimSnapshot, EligibilityResult } from "@/domain/types";
import { validateClaimSnapshotInput } from "@/domain/validation";
import {
  computeRequiredXlmStroops,
  evaluateAssetAndIssuerRule,
  evaluateClaimLifecycleRule,
  evaluateNetworkAndDataRule,
  evaluateProviderRouteRule,
  evaluateRecipientAccountRule,
  makeEligibleResult,
  type RuleContext,
} from "./rules";

export const DEFAULT_RECOVERY_POLICY_VERSION = "claimlift-policy-v2.0.0";

export interface EvaluateRecoveryOptions {
  readonly policyVersion?: string | undefined;
}

/**
 * Deterministic, pure recovery decision engine.
 *
 * Guarantees:
 * - Zero network requests, database access, Stellar SDK calls, or AI/LLM involvement.
 * - Zero hidden mutable global state.
 * - Identical valid input always produces an identical EligibilityResult.
 * - Fails closed on incomplete, stale, or unknown ledger/provider facts.
 */
export function evaluateRecoveryEligibility(
  snapshot: ClaimSnapshot,
  options?: EvaluateRecoveryOptions,
): EligibilityResult {
  validateClaimSnapshotInput(snapshot);

  const policyVersion = options?.policyVersion ?? DEFAULT_RECOVERY_POLICY_VERSION;
  const requiredXlmStroops = formatStroops(computeRequiredXlmStroops(snapshot));

  const ctx: RuleContext = {
    policyVersion,
    snapshotId: snapshot.snapshotId,
    ledgerSequence: snapshot.observation.ledgerSequence,
    estimatedRequiredXlmStroops: requiredXlmStroops,
  };

  const rules = [
    evaluateNetworkAndDataRule,
    evaluateClaimLifecycleRule,
    evaluateAssetAndIssuerRule,
    evaluateRecipientAccountRule,
    evaluateProviderRouteRule,
  ] as const;

  for (const rule of rules) {
    const outcome = rule(snapshot, ctx);
    if (outcome !== null) {
      return outcome;
    }
  }

  return makeEligibleResult(ctx, [
    "Recipient must review and explicitly sign the exact 4-operation recovery transaction.",
    "Provider must re-read fresh ledger state, verify recipient signature, and co-sign before submission.",
    "Provider XLM supply is an outright Testnet transfer (not native reserve sponsorship).",
    "Settlement must be independently verified against the Stellar Testnet ledger before issuing a receipt.",
  ]);
}

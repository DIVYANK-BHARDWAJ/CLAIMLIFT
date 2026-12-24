import { randomUUID } from "node:crypto";
import { computeQuoteBreakdown, evaluateRecoveryEligibility, type ClaimSnapshot } from "@/domain";
import { CoreOrchestrationError } from "./errors";
import type { ProviderCatalogPort, QuoteRepository, StoredRecoveryQuote } from "./ports";

export interface QuoteServiceDeps {
  readonly quotes: QuoteRepository;
  readonly providerCatalog: ProviderCatalogPort;
  readonly createQuoteWithReservationTx?:
    ((quote: StoredRecoveryQuote) => Promise<void>) | undefined;
  readonly onQuoteReleased?: ((quoteId: string, reason: string) => Promise<unknown>) | undefined;
  readonly now?: (() => Date) | undefined;
}

export interface CreateQuoteInput {
  readonly sessionId: string;
  readonly snapshot: ClaimSnapshot;
}

export interface AssertQuoteMatchInput {
  readonly recipientPublicKey: string;
  readonly balanceId: string;
  readonly assetCode: string;
  readonly assetIssuer: string;
}

export function isQuoteExpired(quote: StoredRecoveryQuote, now: Date): boolean {
  return now.getTime() >= Date.parse(quote.expiresAt);
}

/**
 * Validates that a quote is active (or accepted where permitted), unexpired,
 * and bound to the exact recipient, claimable balance ID, and asset (code + issuer).
 */
export function assertQuoteValidForUse(
  quote: StoredRecoveryQuote,
  expected: AssertQuoteMatchInput,
  options?: {
    readonly allowedStatuses?: readonly StoredRecoveryQuote["status"][] | undefined;
    readonly now?: Date | undefined;
  },
): void {
  const now = options?.now ?? new Date();
  const allowedStatuses = options?.allowedStatuses ?? ["ACTIVE", "ACCEPTED"];

  if (!allowedStatuses.includes(quote.status)) {
    throw new CoreOrchestrationError(
      "QUOTE_STATUS_INVALID",
      `Quote "${quote.quoteId}" has status "${quote.status}" and cannot be used here.`,
      { httpStatus: 409 },
    );
  }

  if (isQuoteExpired(quote, now)) {
    throw new CoreOrchestrationError(
      "QUOTE_EXPIRED",
      `Quote "${quote.quoteId}" expired at ${quote.expiresAt}. Request a fresh quote.`,
      { httpStatus: 409 },
    );
  }

  if (quote.recipientPublicKey !== expected.recipientPublicKey) {
    throw new CoreOrchestrationError(
      "QUOTE_MISMATCH",
      "Quote recipient public key does not match the request.",
      { httpStatus: 400 },
    );
  }

  if (quote.balanceId.toLowerCase() !== expected.balanceId.toLowerCase()) {
    throw new CoreOrchestrationError(
      "QUOTE_MISMATCH",
      "Quote claimable balance ID does not match the request.",
      { httpStatus: 400 },
    );
  }

  if (quote.asset.code !== expected.assetCode || quote.asset.issuer !== expected.assetIssuer) {
    throw new CoreOrchestrationError(
      "QUOTE_MISMATCH",
      "Quote asset code or issuer does not match the request.",
      { httpStatus: 400 },
    );
  }
}

export function createQuoteService(deps: QuoteServiceDeps) {
  const getNow = deps.now ?? (() => new Date());

  return {
    async createQuote(input: CreateQuoteInput): Promise<StoredRecoveryQuote> {
      if (!input.snapshot.observation.isFresh) {
        throw new CoreOrchestrationError(
          "LEDGER_STALE",
          "Stellar Testnet ledger snapshot is stale. Refresh before requesting a quote.",
          { httpStatus: 503, retryable: true },
        );
      }

      // First check non-provider rules (network, ledger completeness, claim lifecycle, account).
      const preCheckSnapshot: ClaimSnapshot = input.snapshot.provider.available
        ? input.snapshot
        : {
            ...input.snapshot,
            provider: {
              available: true,
              providerId: "pending-lookup",
              supportsAsset: true,
              hasSufficientInventory: true,
              minClaimAmountStroops: null,
              maxClaimAmountStroops: null,
              xlmFundingStroops: null,
              quotePolicyVersion: null,
            },
          };

      const preEligibility = evaluateRecoveryEligibility(preCheckSnapshot);
      if (
        preEligibility.disposition !== "ELIGIBLE" ||
        !preEligibility.providerFundedRoutePermitted
      ) {
        throw new CoreOrchestrationError(
          "NOT_ELIGIBLE",
          `Claim is not eligible for a provider-funded recovery quote (${preEligibility.disposition}: ${preEligibility.reasonCode}).`,
          { httpStatus: 409 },
        );
      }

      const offer = await deps.providerCatalog.getQuoteOfferForClaim(
        input.snapshot,
        preEligibility,
      );
      if (offer === null) {
        throw new CoreOrchestrationError(
          "PROVIDER_UNAVAILABLE",
          "No live recovery provider offer is currently available for this claim.",
          { httpStatus: 503, retryable: true },
        );
      }

      const breakdown = computeQuoteBreakdown({
        grossClaimAmountStroops: input.snapshot.amountStroops,
        xlmFundingStroops: offer.xlmFundingStroops,
        providerCompensationStroops: offer.providerCompensationStroops,
        platformFeeStroops: offer.platformFeeStroops,
        estimatedNetworkFeeStroops: offer.estimatedNetworkFeeStroops,
        currentSpendableXlmStroops: input.snapshot.recipientAccount.spendableXlmStroops,
        trustlineReserveDeltaStroops: input.snapshot.recipientAccount.trustlineReserveDeltaStroops,
      });

      const createdAt = getNow();
      const expiresAt = new Date(createdAt.getTime() + offer.quoteTtlSeconds * 1000);

      const quote: StoredRecoveryQuote = {
        quoteId: `q_${randomUUID()}`,
        sessionId: input.sessionId,
        status: "ACTIVE",
        network: "TESTNET",
        providerId: offer.providerId,
        providerPublicKey: offer.providerPublicKey,
        recipientPublicKey: input.snapshot.recipientPublicKey,
        balanceId: input.snapshot.balanceId,
        asset: input.snapshot.asset,
        breakdown,
        policyVersion: offer.policyVersion,
        createdAt: createdAt.toISOString(),
        expiresAt: expiresAt.toISOString(),
      };

      if (deps.createQuoteWithReservationTx) {
        await deps.createQuoteWithReservationTx(quote);
      } else {
        await deps.quotes.create(quote);
      }
      return quote;
    },

    async getQuote(quoteId: string): Promise<StoredRecoveryQuote> {
      const quote = await deps.quotes.getById(quoteId);
      if (quote === null) {
        throw new CoreOrchestrationError(
          "QUOTE_NOT_FOUND",
          `Recovery quote "${quoteId}" was not found.`,
          { httpStatus: 404 },
        );
      }

      if (quote.status === "ACTIVE" && isQuoteExpired(quote, getNow())) {
        await deps.quotes.updateStatus(quote.quoteId, "EXPIRED");
        await deps.onQuoteReleased?.(quote.quoteId, "QUOTE_EXPIRED");
        return { ...quote, status: "EXPIRED" };
      }

      return quote;
    },

    async acceptQuote(
      quoteId: string,
      expected: AssertQuoteMatchInput,
    ): Promise<StoredRecoveryQuote> {
      const quote = await this.getQuote(quoteId);
      assertQuoteValidForUse(quote, expected, {
        allowedStatuses: ["ACTIVE"],
        now: getNow(),
      });

      await deps.quotes.updateStatus(quote.quoteId, "ACCEPTED");
      return { ...quote, status: "ACCEPTED" };
    },
  };
}

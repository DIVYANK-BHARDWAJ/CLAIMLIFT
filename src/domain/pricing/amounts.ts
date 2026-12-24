import { DomainError } from "@/domain/errors";
import type { RecoveryQuoteBreakdown, StroopsString } from "@/domain/types";

export const STROOPS_PER_UNIT = 10_000_000n;
const INTEGER_STRING_PATTERN = /^\d+$/;

/**
 * Parses a non-negative integer stroops string into bigint.
 * Rejects decimals, whitespace, negative values, and scientific notation.
 */
export function parseStroops(value: StroopsString, fieldName = "amount"): bigint {
  if (!INTEGER_STRING_PATTERN.test(value)) {
    throw new DomainError(
      "INVALID_AMOUNT",
      `Invalid stroops integer string for "${fieldName}": "${value}".`,
      { details: { fieldName, value } },
    );
  }
  return BigInt(value);
}

/**
 * Formats a non-negative bigint stroops amount as a canonical integer string.
 */
export function formatStroops(value: bigint, fieldName = "amount"): StroopsString {
  if (value < 0n) {
    throw new DomainError(
      "INVALID_AMOUNT",
      `Stroops amount for "${fieldName}" cannot be negative.`,
      { details: { fieldName, value: value.toString() } },
    );
  }
  return value.toString();
}

export function compareStroops(a: StroopsString, b: StroopsString): -1 | 0 | 1 {
  const left = parseStroops(a, "left");
  const right = parseStroops(b, "right");
  if (left < right) return -1;
  if (left > right) return 1;
  return 0;
}

export function addStroops(a: StroopsString, b: StroopsString): StroopsString {
  return formatStroops(parseStroops(a, "left") + parseStroops(b, "right"));
}

export function subtractStroops(a: StroopsString, b: StroopsString): StroopsString {
  const result = parseStroops(a, "left") - parseStroops(b, "right");
  if (result < 0n) {
    throw new DomainError(
      "AMOUNT_OUT_OF_RANGE",
      "Subtraction would result in a negative stroops amount.",
      { details: { left: a, right: b } },
    );
  }
  return formatStroops(result);
}

export interface QuoteBreakdownInput {
  readonly grossClaimAmountStroops: StroopsString;
  readonly xlmFundingStroops: StroopsString;
  readonly providerCompensationStroops: StroopsString;
  readonly platformFeeStroops: StroopsString;
  readonly estimatedNetworkFeeStroops: StroopsString;
  readonly currentSpendableXlmStroops: StroopsString;
  readonly trustlineReserveDeltaStroops: StroopsString;
}

/**
 * Computes a transparent recovery quote breakdown using exact integer math.
 * Always labels fundingMechanism as OUTRIGHT_XLM_TRANSFER (never native reserve sponsorship).
 */
export function computeQuoteBreakdown(input: QuoteBreakdownInput): RecoveryQuoteBreakdown {
  const gross = parseStroops(input.grossClaimAmountStroops, "grossClaimAmountStroops");
  const xlmFunding = parseStroops(input.xlmFundingStroops, "xlmFundingStroops");
  const providerComp = parseStroops(
    input.providerCompensationStroops,
    "providerCompensationStroops",
  );
  const platformFee = parseStroops(input.platformFeeStroops, "platformFeeStroops");
  const networkFee = parseStroops(input.estimatedNetworkFeeStroops, "estimatedNetworkFeeStroops");
  const currentSpendable = parseStroops(
    input.currentSpendableXlmStroops,
    "currentSpendableXlmStroops",
  );
  const reserveDelta = parseStroops(
    input.trustlineReserveDeltaStroops,
    "trustlineReserveDeltaStroops",
  );

  const totalAssetDeductions = providerComp + platformFee;
  if (totalAssetDeductions >= gross) {
    throw new DomainError(
      "AMOUNT_OUT_OF_RANGE",
      "Total provider compensation and platform fees must be strictly less than gross claim amount.",
      {
        details: {
          grossClaimAmountStroops: input.grossClaimAmountStroops,
          totalAssetDeductionsStroops: totalAssetDeductions.toString(),
        },
      },
    );
  }

  const expectedNetAsset = gross - totalAssetDeductions;
  const remainingSpendableXlm = currentSpendable + xlmFunding - reserveDelta - networkFee;

  if (remainingSpendableXlm < 0n) {
    throw new DomainError(
      "AMOUNT_OUT_OF_RANGE",
      "Provider XLM funding plus current spendable XLM does not cover the trustline reserve delta and network fee.",
      {
        details: {
          availableStroops: (currentSpendable + xlmFunding).toString(),
          requiredStroops: (reserveDelta + networkFee).toString(),
        },
      },
    );
  }

  return {
    grossClaimAmountStroops: formatStroops(gross),
    xlmFundingStroops: formatStroops(xlmFunding),
    fundingMechanism: "OUTRIGHT_XLM_TRANSFER",
    providerCompensationStroops: formatStroops(providerComp),
    platformFeeStroops: formatStroops(platformFee),
    estimatedNetworkFeeStroops: formatStroops(networkFee),
    trustlineReserveDeltaStroops: formatStroops(reserveDelta),
    expectedNetAssetAmountStroops: formatStroops(expectedNetAsset),
    expectedRemainingSpendableXlmStroops: formatStroops(remainingSpendableXlm),
  };
}

const STROOPS_DECIMALS = 7;

/**
 * Formats an exact integer stroops string as a human-readable decimal string
 * without floating-point arithmetic or lossy rounding.
 */
export function stroopsToDecimal(stroops: string): string {
  if (!/^\d+$/.test(stroops)) {
    return stroops;
  }
  const padded = stroops.padStart(STROOPS_DECIMALS + 1, "0");
  const whole = padded.slice(0, padded.length - STROOPS_DECIMALS);
  const fraction = padded.slice(padded.length - STROOPS_DECIMALS).replace(/0+$/, "");
  return fraction.length > 0 ? `${whole}.${fraction}` : whole;
}

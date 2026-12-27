import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";

export function cn(...inputs: ClassValue[]): string {
  return twMerge(clsx(inputs));
}

/**
 * Shortens long Stellar public keys, claimable balance IDs, or tx hashes for display.
 */
export function truncateMiddle(value: string, head = 6, tail = 6): string {
  if (value.length <= head + tail + 3) {
    return value;
  }
  return `${value.slice(0, head)}...${value.slice(-tail)}`;
}

const TX_HASH_HEX_RE = /^[0-9a-fA-F]{64}$/;

/**
 * Strict validation for Stellar 64-character hexadecimal transaction hashes.
 */
export function isSafeTxHash(value: string | null | undefined): value is string {
  return typeof value === "string" && TX_HASH_HEX_RE.test(value.trim());
}

/**
 * Strict allowlist validator for external HTTPS links.
 * Rejects non-HTTPS schemes (script/data/http) and non-allowlisted origins.
 */
export function sanitizeExternalHttpsUrl(
  raw: string | null | undefined,
  allowedOrigins: readonly string[] = ["https://stellar.expert"],
): string | null {
  if (!raw || typeof raw !== "string") {
    return null;
  }
  let parsed: URL;
  try {
    parsed = new URL(raw.trim());
  } catch {
    return null;
  }
  if (parsed.protocol !== "https:") {
    return null;
  }
  if (!allowedOrigins.includes(parsed.origin)) {
    return null;
  }
  return parsed.toString();
}

import { Networks } from "@stellar/stellar-sdk";
import { StellarAdapterError } from "./errors";

export const TESTNET_NETWORK = "TESTNET" as const;
export const TESTNET_PASSPHRASE = Networks.TESTNET;
export const TESTNET_HORIZON_URL = "https://horizon-testnet.stellar.org";

export const FORBIDDEN_MAINNET_HOSTS: ReadonlySet<string> = new Set([
  "horizon.stellar.org",
  "horizon-live.stellar.org",
]);

export interface StellarTestnetConfig {
  readonly network: typeof TESTNET_NETWORK;
  readonly networkPassphrase: string;
  readonly horizonUrl: string;
  readonly timeoutMs: number;
}

/**
 * Validates and normalizes Stellar Testnet configuration.
 * Explicitly rejects Mainnet URLs, non-HTTPS endpoints, and unexpected network passphrases.
 * Never falls back silently to another network.
 */
export function resolveTestnetConfig(overrides?: {
  readonly network?: string | undefined;
  readonly networkPassphrase?: string | undefined;
  readonly horizonUrl?: string | undefined;
  readonly timeoutMs?: number | undefined;
}): StellarTestnetConfig {
  const network = overrides?.network ?? process.env["NEXT_PUBLIC_STELLAR_NETWORK"] ?? "TESTNET";
  if (network !== TESTNET_NETWORK) {
    throw new StellarAdapterError(
      "UNSUPPORTED_NETWORK",
      `Unsupported Stellar network "${network}". CLAIMLIFT MVP is strictly Testnet-only.`,
    );
  }

  const networkPassphrase =
    overrides?.networkPassphrase ??
    process.env["NEXT_PUBLIC_STELLAR_NETWORK_PASSPHRASE"] ??
    TESTNET_PASSPHRASE;
  if (networkPassphrase !== TESTNET_PASSPHRASE) {
    throw new StellarAdapterError(
      "UNSUPPORTED_NETWORK",
      "Unexpected Stellar network passphrase. Mainnet and custom networks are rejected.",
    );
  }

  const rawHorizonUrl =
    overrides?.horizonUrl ?? process.env["NEXT_PUBLIC_HORIZON_URL"] ?? TESTNET_HORIZON_URL;

  let parsedUrl: URL;
  try {
    parsedUrl = new URL(rawHorizonUrl);
  } catch (error) {
    throw new StellarAdapterError(
      "UNSUPPORTED_NETWORK",
      `Invalid Horizon URL "${rawHorizonUrl}".`,
      { cause: error },
    );
  }

  if (parsedUrl.protocol !== "https:") {
    throw new StellarAdapterError(
      "UNSUPPORTED_NETWORK",
      `Horizon URL must use HTTPS. Received protocol "${parsedUrl.protocol}".`,
    );
  }

  const hostname = parsedUrl.hostname.toLowerCase();
  if (FORBIDDEN_MAINNET_HOSTS.has(hostname) || hostname.includes("mainnet")) {
    throw new StellarAdapterError(
      "UNSUPPORTED_NETWORK",
      `Mainnet Horizon endpoint "${hostname}" is explicitly prohibited in this Testnet-only MVP.`,
    );
  }

  const timeoutMs = overrides?.timeoutMs ?? 8_000;
  if (!Number.isInteger(timeoutMs) || timeoutMs < 500 || timeoutMs > 60_000) {
    throw new StellarAdapterError(
      "UNSUPPORTED_NETWORK",
      `Invalid Horizon timeoutMs "${String(timeoutMs)}". Expected integer between 500 and 60000.`,
    );
  }

  return {
    network: TESTNET_NETWORK,
    networkPassphrase,
    horizonUrl: rawHorizonUrl.replace(/\/+$/, ""),
    timeoutMs,
  };
}

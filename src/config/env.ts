export const STELLAR_TESTNET_PASSPHRASE = "Test SDF Network ; September 2015";
export const STELLAR_TESTNET_HORIZON_URL = "https://horizon-testnet.stellar.org";

export type AllowedNetwork = "TESTNET";

export interface PublicNetworkConfig {
  readonly network: AllowedNetwork;
  readonly networkPassphrase: string;
  readonly horizonUrl: string;
}

/**
 * Resolves the public Stellar network configuration.
 * CLAIMLIFT MVP is strictly Testnet-only and rejects unexpected network values.
 */
export function getPublicNetworkConfig(): PublicNetworkConfig {
  const rawNetwork = process.env["NEXT_PUBLIC_STELLAR_NETWORK"] ?? "TESTNET";
  if (rawNetwork !== "TESTNET") {
    throw new Error(
      `Unsupported Stellar network "${rawNetwork}". CLAIMLIFT MVP is strictly Testnet-only.`,
    );
  }

  const networkPassphrase =
    process.env["NEXT_PUBLIC_STELLAR_NETWORK_PASSPHRASE"] ?? STELLAR_TESTNET_PASSPHRASE;
  if (networkPassphrase !== STELLAR_TESTNET_PASSPHRASE) {
    throw new Error(
      "Unexpected Stellar network passphrase. Only Stellar Testnet is permitted in this MVP.",
    );
  }

  const horizonUrl = process.env["NEXT_PUBLIC_HORIZON_URL"] ?? STELLAR_TESTNET_HORIZON_URL;

  return {
    network: "TESTNET",
    networkPassphrase,
    horizonUrl,
  };
}

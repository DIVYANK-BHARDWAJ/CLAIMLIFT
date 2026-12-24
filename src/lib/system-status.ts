import { createTestnetHorizonClient } from "@/stellar";

export type ServiceHealthState = "ONLINE" | "READY" | "NOT_CONFIGURED" | "UNAVAILABLE" | "UNKNOWN";

export interface SystemServiceStatus {
  readonly id: "horizon" | "engine" | "provider" | "verifier";
  readonly label: string;
  readonly state: ServiceHealthState;
  readonly badgeLabel: string;
  readonly detail: string;
}

/**
 * Checks live runtime health of CLAIMLIFT services without modifying API contracts.
 * Never hardcodes external services as online.
 */
export async function getLiveSystemStatus(): Promise<readonly SystemServiceStatus[]> {
  let horizonOnline = false;
  let horizonDetail = "Unable to reach Stellar Testnet Horizon.";

  try {
    const client = createTestnetHorizonClient({ timeoutMs: 2500 });
    const latest = await client.fetchLatestLedger();
    horizonOnline = true;
    horizonDetail = `Ledger #${latest.sequence}`;
  } catch {
    horizonOnline = false;
  }

  const providerKeyConfigured = Boolean(process.env["PROVIDER_SIGNER_SECRET_KEY"]?.trim());

  return [
    {
      id: "horizon",
      label: "Stellar Testnet Horizon",
      state: horizonOnline ? "ONLINE" : "UNAVAILABLE",
      badgeLabel: horizonOnline ? "Online" : "Unavailable",
      detail: horizonDetail,
    },
    {
      id: "engine",
      label: "Recovery Engine",
      state: "READY",
      badgeLabel: "Ready",
      detail: "Deterministic pure policy module loaded.",
    },
    {
      id: "provider",
      label: "Provider Availability",
      state: providerKeyConfigured ? "UNKNOWN" : "NOT_CONFIGURED",
      badgeLabel: providerKeyConfigured ? "Signer Set" : "Not Configured",
      detail: providerKeyConfigured
        ? "Signer configured; live provider inventory catalog not yet attached."
        : "No live provider signer or inventory catalog configured.",
    },
    {
      id: "verifier",
      label: "Receipt Verification",
      state: horizonOnline ? "READY" : "UNKNOWN",
      badgeLabel: horizonOnline ? "Ready" : "Unknown",
      detail: horizonOnline
        ? "Direct Horizon Testnet envelope decoding available."
        : "Depends on Stellar Testnet Horizon reachability.",
    },
  ];
}

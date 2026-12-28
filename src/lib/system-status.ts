import { checkHorizonReadinessCached } from "@/core";
import { isLiveProviderConnected } from "@/core/provider-inspection";

export type ServiceHealthState = "ONLINE" | "READY" | "NOT_CONFIGURED" | "UNAVAILABLE" | "UNKNOWN";

export interface SystemServiceStatus {
  readonly id: "horizon" | "engine" | "provider" | "verifier";
  readonly label: string;
  readonly state: ServiceHealthState;
  readonly badgeLabel: string;
  readonly detail: string;
}

const HOME_HORIZON_CACHE_TTL_MS = 30_000;
let providerConnectedCache: { ok: boolean; expiresAtMs: number } | null = null;

async function getProviderConnectedCached(): Promise<boolean> {
  const now = Date.now();
  if (providerConnectedCache && now < providerConnectedCache.expiresAtMs) {
    return providerConnectedCache.ok;
  }
  const ok = await isLiveProviderConnected().catch(() => false);
  providerConnectedCache = { ok, expiresAtMs: now + HOME_HORIZON_CACHE_TTL_MS };
  return ok;
}

/**
 * Checks live runtime health of CLAIMLIFT services without blocking SSR on
 * every navigation (reuses cached Horizon readiness probe + cached DB provider check).
 * Never hardcodes external services as online.
 */
export async function getLiveSystemStatus(): Promise<readonly SystemServiceStatus[]> {
  const [horizonStatus, providerConnected] = await Promise.all([
    checkHorizonReadinessCached({ ttlMs: HOME_HORIZON_CACHE_TTL_MS }),
    getProviderConnectedCached(),
  ]);

  const horizonOnline = horizonStatus.ok;
  const horizonDetail = horizonOnline
    ? horizonStatus.cached
      ? `Reachable (cached ${Math.round(horizonStatus.ageMs / 1000)}s ago)`
      : "Reachable on Stellar Testnet"
    : "Unable to reach Stellar Testnet Horizon.";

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
      state: providerConnected ? "ONLINE" : providerKeyConfigured ? "UNKNOWN" : "NOT_CONFIGURED",
      badgeLabel: providerConnected
        ? "Active"
        : providerKeyConfigured
          ? "Pending Inventory"
          : "Not Configured",
      detail: providerConnected
        ? "Active Testnet provider and XLM inventory verified in PostgreSQL."
        : providerKeyConfigured
          ? "Signer configured; active Testnet provider inventory not yet seeded."
          : "No live provider signer or inventory catalog configured.",
    },
    {
      id: "verifier",
      label: "Receipt Verification",
      state: horizonOnline ? "READY" : "UNKNOWN",
      badgeLabel: horizonOnline ? "Ready" : "Unknown",
      detail: horizonOnline
        ? "Direct Horizon Testnet envelope & dual-signature verification available."
        : "Depends on Stellar Testnet Horizon reachability.",
    },
  ];
}

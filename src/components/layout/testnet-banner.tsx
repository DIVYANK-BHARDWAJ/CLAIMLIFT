import { FlaskConical } from "lucide-react";

export function TestnetBanner() {
  return (
    <div
      role="banner"
      className="flex flex-wrap items-center justify-center gap-x-2 gap-y-1 border-b border-status-testnet-border bg-status-testnet-bg px-4 py-1.5 text-xs text-status-testnet"
    >
      <span className="inline-flex items-center gap-1.5 font-semibold tracking-wide uppercase">
        <FlaskConical className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        Stellar Testnet Only
      </span>
      <span className="hidden text-status-testnet/50 sm:inline" aria-hidden="true">
        |
      </span>
      <span className="text-center font-medium">
        Mainnet is out of scope for this MVP. No real-value assets or live funds are processed.
      </span>
    </div>
  );
}

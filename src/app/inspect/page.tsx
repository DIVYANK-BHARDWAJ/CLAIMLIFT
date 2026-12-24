import { ClaimInspector } from "@/components/features/inspect/claim-inspector";
import { Badge } from "@/components/ui";

export default function InspectPage() {
  return (
    <div className="animate-fade-up space-y-6">
      <div>
        <div className="mb-2 flex items-center gap-2">
          <Badge variant="brand">Live Horizon Read</Badge>
          <Badge variant="testnet">Testnet Only</Badge>
        </div>
        <h1 className="text-2xl font-bold tracking-tight text-white sm:text-3xl">
          Claimable Balance Inspection
        </h1>
        <p className="mt-1.5 max-w-2xl text-sm text-ink-secondary">
          Inspect live Stellar Testnet accounts and pending claimable balances, normalized into
          deterministic eligibility outcomes. Read-only — no wallet signature or secret key needed.
        </p>
      </div>

      <ClaimInspector />
    </div>
  );
}

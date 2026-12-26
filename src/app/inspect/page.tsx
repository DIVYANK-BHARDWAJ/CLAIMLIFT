import { ClaimInspector } from "@/components/features/inspect/claim-inspector";
import { PageHeader } from "@/components/layout/page-header";

export default function InspectPage() {
  return (
    <div className="animate-fade-up space-y-10">
      <PageHeader
        eyebrow="Live Horizon Read"
        title={
          <>
            Claimable Balance <span className="text-[#9b6df6] italic">Inspection</span>
          </>
        }
        description="Inspect live Stellar Testnet accounts and pending claimable balances, normalized into deterministic eligibility outcomes. Read-only — no wallet signature or secret key needed."
      />

      <ClaimInspector />
    </div>
  );
}

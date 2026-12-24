import { SearchCode } from "lucide-react";
import {
  Alert,
  Badge,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui";

export default function InspectPage() {
  return (
    <div className="space-y-6">
      <div>
        <div className="mb-2 flex items-center gap-2">
          <Badge variant="neutral">Scheduled: Milestone 3</Badge>
          <Badge variant="testnet">Testnet Only</Badge>
        </div>
        <h1 className="text-2xl font-bold tracking-tight text-ink">Claimable Balance Inspection</h1>
        <p className="mt-1 text-sm text-ink-secondary">
          Read-only inspection of Stellar Testnet accounts and pending claimable balances without
          requesting wallet secret keys.
        </p>
      </div>

      <Alert variant="info" title="Not yet connected to Horizon">
        The read adapter (`src/stellar/read-adapter.ts`) and deterministic eligibility engine
        (`src/domain/engine/`) will be wired here in Milestones 2 and 3. No mock claims are shown as
        live ledger data.
      </Alert>

      <Card>
        <CardHeader>
          <div className="flex items-center gap-2">
            <SearchCode className="h-5 w-5 text-brand" aria-hidden="true" />
            <CardTitle>Planned Inspection Workflow</CardTitle>
          </div>
          <CardDescription>What this workspace will support once Milestone 3 lands</CardDescription>
        </CardHeader>
        <CardContent>
          <ul className="list-disc space-y-2 pl-5 text-sm text-ink-secondary">
            <li>Enter any Stellar Testnet public key (`G...`) for read-only inspection.</li>
            <li>
              List discoverable pending claimable balances with asset code, issuer and amount.
            </li>
            <li>Run the deterministic decision engine and display typed reason codes.</li>
            <li>Clearly distinguish Testnet ledger snapshots from illustrative demo fixtures.</li>
          </ul>
        </CardContent>
      </Card>
    </div>
  );
}

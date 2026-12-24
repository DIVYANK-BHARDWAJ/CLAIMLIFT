import { ArrowLeftRight } from "lucide-react";
import {
  Alert,
  Badge,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui";

export default function RecoverPage() {
  return (
    <div className="space-y-6">
      <div>
        <div className="mb-2 flex items-center gap-2">
          <Badge variant="neutral">Scheduled: Milestones 4–6</Badge>
          <Badge variant="testnet">Testnet Only</Badge>
        </div>
        <h1 className="text-2xl font-bold tracking-tight text-ink">Recovery Options & Signing</h1>
        <p className="mt-1 text-sm text-ink-secondary">
          Transparent fee breakdown, net recipient outcome, decoded operations review, and
          wallet-approved dual-signature coordination.
        </p>
      </div>

      <Alert variant="info" title="Wallet adapter & signing not yet enabled">
        `@creit.tech/stellar-wallets-kit` will be integrated behind a wallet adapter interface in
        Milestone 4. No fake signatures or simulated settlements are implemented.
      </Alert>

      <Card>
        <CardHeader>
          <div className="flex items-center gap-2">
            <ArrowLeftRight className="h-5 w-5 text-brand" aria-hidden="true" />
            <CardTitle>Planned 4-Operation Atomic Route (MVP)</CardTitle>
          </div>
          <CardDescription>
            Outright Testnet XLM transfer — explicitly not native reserve sponsorship
          </CardDescription>
        </CardHeader>
        <CardContent>
          <ol className="list-decimal space-y-2 pl-5 text-sm text-ink-secondary">
            <li>Provider transfers bounded Testnet XLM to recipient.</li>
            <li>Recipient establishes trustline for the exact issued asset and issuer.</li>
            <li>Recipient claims the exact claimable balance ID.</li>
            <li>Recipient pays the agreed asset compensation to the provider.</li>
          </ol>
        </CardContent>
      </Card>
    </div>
  );
}

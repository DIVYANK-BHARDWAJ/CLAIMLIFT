import { History } from "lucide-react";
import {
  Alert,
  Badge,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui";

export default function HistoryPage() {
  return (
    <div className="space-y-6">
      <div>
        <div className="mb-2 flex items-center gap-2">
          <Badge variant="neutral">Scheduled: Milestones 5–6</Badge>
          <Badge variant="testnet">Testnet Only</Badge>
        </div>
        <h1 className="text-2xl font-bold tracking-tight text-ink">
          Transaction & Attempt History
        </h1>
        <p className="mt-1 text-sm text-ink-secondary">
          Track recovery attempts through the deterministic state machine with hash-first
          reconciliation.
        </p>
      </div>

      <Alert variant="info" title="No attempts recorded">
        Attempt lifecycle persistence integrates with Member 2&apos;s database layer through the
        repository ports in `src/core/ports/`.
      </Alert>

      <Card>
        <CardHeader>
          <div className="flex items-center gap-2">
            <History className="h-5 w-5 text-brand" aria-hidden="true" />
            <CardTitle>Attempt State Machine</CardTitle>
          </div>
          <CardDescription>Authoritative transitions enforced server-side</CardDescription>
        </CardHeader>
        <CardContent>
          <p className="rounded-lg border border-border bg-canvas p-3 font-mono text-xs leading-6 text-ink-secondary">
            CREATED → ELIGIBILITY_CHECKED → QUOTED → ACCEPTED → DRAFTED → RECIPIENT_SIGNED →
            PROVIDER_SIGNED → SUBMITTED → (UNKNOWN →) CONFIRMED | FAILED
          </p>
        </CardContent>
      </Card>
    </div>
  );
}

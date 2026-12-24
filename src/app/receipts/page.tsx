import { FileCheck2 } from "lucide-react";
import {
  Alert,
  Badge,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui";

export default function ReceiptsPage() {
  return (
    <div className="space-y-6">
      <div>
        <div className="mb-2 flex items-center gap-2">
          <Badge variant="neutral">Scheduled: Milestone 6</Badge>
          <Badge variant="testnet">Testnet Only</Badge>
        </div>
        <h1 className="text-2xl font-bold tracking-tight text-ink">Verifiable Receipts</h1>
        <p className="mt-1 text-sm text-ink-secondary">
          Independently verify Stellar Testnet transaction hashes against expected claim outcomes
          and ledger effects.
        </p>
      </div>

      <Alert variant="info" title="Verifier pending Milestone 6">
        Success states will never be claimed without independent ledger-level confirmation matching
        the expected transaction hash, operations, asset issuer, and amounts.
      </Alert>

      <Card>
        <CardHeader>
          <div className="flex items-center gap-2">
            <FileCheck2 className="h-5 w-5 text-brand" aria-hidden="true" />
            <CardTitle>Receipt Verification Fields</CardTitle>
          </div>
          <CardDescription>Public-safe evidence fields — no private session data</CardDescription>
        </CardHeader>
        <CardContent>
          <ul className="list-disc space-y-2 pl-5 text-sm text-ink-secondary">
            <li>Network identifier, transaction hash and verified ledger sequence.</li>
            <li>Operation-by-operation checks against expected recovery terms.</li>
            <li>Actual asset amounts received by recipient and paid to provider.</li>
            <li>Explicit verification status (`VERIFIED`, `MISMATCH`, or `NOT_FOUND`).</li>
          </ul>
        </CardContent>
      </Card>
    </div>
  );
}

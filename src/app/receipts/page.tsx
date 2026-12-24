import { ReceiptVerifierForm } from "@/components/features/receipts/receipt-verifier-form";
import { Badge, Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui";

export default function ReceiptsPage() {
  return (
    <div className="animate-fade-up space-y-6">
      <div>
        <div className="mb-2 flex items-center gap-2">
          <Badge variant="brand">Independent Verifier</Badge>
          <Badge variant="testnet">Testnet Only</Badge>
        </div>
        <h1 className="text-2xl font-bold tracking-tight text-white sm:text-3xl">
          Verifiable Receipts
        </h1>
        <p className="mt-1.5 max-w-2xl text-sm text-ink-secondary">
          Independently verify any Stellar Testnet transaction hash against the canonical
          4-operation CLAIMLIFT recovery format.
        </p>
      </div>

      <ReceiptVerifierForm />

      <Card>
        <CardHeader>
          <CardTitle>Verification Outcomes</CardTitle>
          <CardDescription>
            Every lookup returns one of four explicit, ledger-backed statuses
          </CardDescription>
        </CardHeader>
        <CardContent className="grid gap-3 text-xs sm:grid-cols-2 lg:grid-cols-4">
          <div className="rounded-lg border border-status-eligible-border bg-status-eligible-bg p-3">
            <Badge variant="eligible" className="font-mono">
              VERIFIED
            </Badge>
            <p className="mt-2 text-status-eligible">
              Found, succeeded on ledger, and matched all 4 canonical operations.
            </p>
          </div>
          <div className="rounded-lg border border-status-blocked-border bg-status-blocked-bg p-3">
            <Badge variant="blocked" className="font-mono">
              FAILED
            </Badge>
            <p className="mt-2 text-status-blocked">
              Included on Stellar Testnet with failed execution status.
            </p>
          </div>
          <div className="rounded-xl border border-border bg-[#0b0717]/75 p-3.5">
            <Badge variant="neutral" className="font-mono">
              NOT_FOUND
            </Badge>
            <p className="mt-2 text-ink-secondary">
              No matching transaction exists on Stellar Testnet.
            </p>
          </div>
          <div className="rounded-lg border border-status-testnet-border bg-status-testnet-bg p-3">
            <Badge variant="testnet" className="font-mono">
              UNVERIFIABLE
            </Badge>
            <p className="mt-2 text-status-testnet">
              Non-canonical envelope, unexpected memo/ops, mismatch, or Horizon unreachable.
            </p>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}

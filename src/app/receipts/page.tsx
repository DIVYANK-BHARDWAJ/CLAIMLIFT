import { ReceiptVerifierForm } from "@/components/features/receipts/receipt-verifier-form";
import { PageHeader } from "@/components/layout/page-header";
import { Badge, Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui";

export default function ReceiptsPage() {
  return (
    <div className="animate-fade-up space-y-10">
      <PageHeader
        eyebrow="Independent Verifier"
        title={
          <>
            Verifiable <span className="text-[#9b6df6] italic">Receipts</span>
          </>
        }
        description="Independently verify any Stellar Testnet transaction hash against the canonical 4-operation CLAIMLIFT recovery format."
      />

      <ReceiptVerifierForm />

      <Card className="overflow-hidden">
        <CardHeader>
          <CardTitle>Verification Outcomes</CardTitle>
          <CardDescription>
            Every lookup returns one of four explicit, ledger-backed statuses
          </CardDescription>
        </CardHeader>
        <CardContent className="p-0">
          <div className="grid divide-y divide-white/[0.07] border-t border-white/[0.07] text-xs sm:grid-cols-2 sm:divide-y-0 lg:grid-cols-4 lg:divide-x">
            <div className="space-y-3 p-6 transition-colors hover:bg-white/[0.015]">
              <Badge variant="eligible" className="font-mono text-[10px]">
                VERIFIED
              </Badge>
              <p className="text-[13px] leading-relaxed font-light text-[#a8a4b8]">
                Found, succeeded on ledger, and matched all 4 canonical operations.
              </p>
            </div>
            <div className="space-y-3 p-6 transition-colors hover:bg-white/[0.015] sm:border-l sm:border-white/[0.07] lg:border-l-0">
              <Badge variant="blocked" className="font-mono text-[10px]">
                FAILED
              </Badge>
              <p className="text-[13px] leading-relaxed font-light text-[#a8a4b8]">
                Included on Stellar Testnet with failed execution status.
              </p>
            </div>
            <div className="space-y-3 p-6 transition-colors hover:bg-white/[0.015] sm:border-t sm:border-white/[0.07] lg:border-t-0">
              <Badge variant="neutral" className="font-mono text-[10px]">
                NOT_FOUND
              </Badge>
              <p className="text-[13px] leading-relaxed font-light text-[#a8a4b8]">
                No matching transaction exists on Stellar Testnet.
              </p>
            </div>
            <div className="space-y-3 p-6 transition-colors hover:bg-white/[0.015] sm:border-t sm:border-l sm:border-white/[0.07] lg:border-t-0 lg:border-l-0">
              <Badge variant="testnet" className="font-mono text-[10px]">
                UNVERIFIABLE
              </Badge>
              <p className="text-[13px] leading-relaxed font-light text-[#a8a4b8]">
                Non-canonical envelope, unexpected memo/ops, mismatch, or Horizon unreachable.
              </p>
            </div>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}

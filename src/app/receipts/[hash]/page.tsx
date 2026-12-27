import Link from "next/link";
import { ArrowLeft, CheckCircle2, ExternalLink, XCircle } from "lucide-react";
import { FourPointStar } from "@/components/layout/brand-mark";
import {
  Alert,
  Badge,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  type BadgeVariant,
} from "@/components/ui";
import { getRecoveryOrchestrator } from "@/core";
import { stroopsToDecimal } from "@/lib/format-stroops";
import { sanitizeExternalHttpsUrl, truncateMiddle } from "@/lib/utils";
import { verifyTransactionOnTestnet, type IndependentVerificationStatus } from "@/stellar";

export const dynamic = "force-dynamic";

const STATUS_BADGE: Readonly<Record<IndependentVerificationStatus, BadgeVariant>> = {
  VERIFIED: "eligible",
  FAILED: "blocked",
  NOT_FOUND: "neutral",
  UNVERIFIABLE: "testnet",
};

export default async function PublicReceiptPage(context: { params: Promise<{ hash: string }> }) {
  const { hash } = await context.params;
  const [verification, storedReceipt] = await Promise.all([
    verifyTransactionOnTestnet(hash),
    getRecoveryOrchestrator().getReceiptByTxHash(hash.trim().toLowerCase()),
  ]);

  const assetLabel = verification.assetCode ?? storedReceipt?.asset.code ?? "Asset";
  const safeExplorerUrl = sanitizeExternalHttpsUrl(verification.explorerUrl, [
    "https://stellar.expert",
  ]);

  return (
    <div className="animate-fade-up space-y-10">
      <div className="border-b border-white/[0.07] pb-9">
        <div className="flex flex-col gap-6 lg:flex-row lg:items-end lg:justify-between">
          <div className="min-w-0">
            <Link
              href="/receipts"
              className="mb-5 inline-flex items-center gap-1.5 text-[12px] font-medium text-ink-secondary transition-colors hover:text-white"
            >
              <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
              Back to Receipt Verifier
            </Link>

            <div className="flex flex-wrap items-center gap-3">
              <FourPointStar className="h-3 w-3 text-[#9b6df6]" />
              <span className="text-[10.5px] font-medium tracking-[0.26em] text-[#a5a0b5] uppercase">
                Ledger Evidence
              </span>
              <Badge variant={STATUS_BADGE[verification.status]} className="font-mono text-[10px]">
                {verification.status}
              </Badge>
              <Badge variant="testnet" className="text-[10px]">
                Testnet Only
              </Badge>
            </div>

            <h1 className="font-editorial mt-4 text-[clamp(2.4rem,4.5vw,3.75rem)] leading-[0.98] font-normal tracking-[-0.02em] text-[#f0eef5]">
              Public Recovery <span className="text-[#9b6df6] italic">Receipt</span>
            </h1>
            <p className="mt-3 font-mono text-xs break-all text-ink-muted">{verification.txHash}</p>
          </div>

          {safeExplorerUrl ? (
            <a
              href={safeExplorerUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex h-10 shrink-0 items-center justify-center gap-2 rounded-full border border-white/[0.14] bg-white/[0.02] px-5 text-[12.5px] font-medium text-[#f0eef5] transition-colors hover:border-white/[0.3] hover:bg-white/[0.06]"
            >
              View on Stellar Expert (Testnet)
              <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
            </a>
          ) : null}
        </div>
      </div>

      <Alert
        variant={
          verification.status === "VERIFIED"
            ? "success"
            : verification.status === "FAILED"
              ? "danger"
              : "warning"
        }
        title={`Independent Ledger Check: ${verification.status}`}
      >
        {verification.reason}
      </Alert>

      {/* Public-Safe Evidence Summary */}
      <Card className="overflow-hidden">
        <CardHeader>
          <CardTitle>Settlement Evidence</CardTitle>
          <CardDescription>
            Verified directly against Stellar Testnet Horizon — no private session or authentication
            data is exposed.
          </CardDescription>
        </CardHeader>
        <CardContent className="p-0">
          <div className="grid border-t border-white/[0.07] text-xs sm:grid-cols-2 lg:grid-cols-3">
            <div className="border-b border-white/[0.07] p-6 sm:border-r">
              <span className="block text-[10px] font-medium tracking-[0.16em] text-ink-muted uppercase">
                Network
              </span>
              <span className="mt-2 block font-mono text-[13.5px] text-[#f2f0f7]">
                {verification.network}
              </span>
            </div>
            <div className="border-b border-white/[0.07] p-6 lg:border-r">
              <span className="block text-[10px] font-medium tracking-[0.16em] text-ink-muted uppercase">
                Ledger Sequence
              </span>
              <span className="mt-2 block font-mono text-[13.5px] text-[#f2f0f7] tabular-nums">
                {verification.ledgerSequence !== null ? `#${verification.ledgerSequence}` : "N/A"}
              </span>
            </div>
            <div className="border-b border-white/[0.07] p-6 sm:border-r lg:border-r-0">
              <span className="block text-[10px] font-medium tracking-[0.16em] text-ink-muted uppercase">
                Verified At
              </span>
              <span className="mt-2 block font-mono text-[13px] text-[#f2f0f7]">
                {verification.verifiedAt}
              </span>
            </div>
            <div className="min-w-0 border-b border-white/[0.07] p-6 lg:border-r">
              <span className="block text-[10px] font-medium tracking-[0.16em] text-ink-muted uppercase">
                Claimable Balance ID
              </span>
              <span
                className="mt-2 block truncate font-mono text-[13px] text-[#f2f0f7]"
                title={verification.balanceId ?? undefined}
              >
                {verification.balanceId ? truncateMiddle(verification.balanceId, 10, 10) : "N/A"}
              </span>
            </div>
            <div className="border-b border-white/[0.07] p-6 sm:border-r">
              <span className="block text-[10px] font-medium tracking-[0.16em] text-ink-muted uppercase">
                Provider XLM Contribution
              </span>
              <span className="mt-2 block font-mono text-[13.5px] text-[#f2f0f7] tabular-nums">
                {verification.xlmFundingStroops
                  ? `${stroopsToDecimal(verification.xlmFundingStroops)} XLM`
                  : "N/A"}
              </span>
            </div>
            <div className="border-b border-white/[0.07] p-6">
              <span className="block text-[10px] font-medium tracking-[0.16em] text-ink-muted uppercase">
                Provider Compensation
              </span>
              <span className="mt-2 block font-mono text-[13.5px] text-[#f2f0f7] tabular-nums">
                {verification.providerCompensationStroops
                  ? `${stroopsToDecimal(verification.providerCompensationStroops)} ${assetLabel}`
                  : "N/A"}
              </span>
            </div>
            <div className="border-b border-white/[0.07] p-6 sm:border-r lg:border-b-0">
              <span className="block text-[10px] font-medium tracking-[0.16em] text-ink-muted uppercase">
                Gross Claimed
              </span>
              <span className="mt-2 block font-mono text-[13.5px] text-[#f2f0f7] tabular-nums">
                {storedReceipt
                  ? `${stroopsToDecimal(storedReceipt.actualGrossClaimedStroops)} ${assetLabel}`
                  : "Check explorer effects"}
              </span>
            </div>
            <div className="border-b border-white/[0.07] p-6 sm:border-b-0 lg:border-r">
              <span className="block text-[10px] font-medium tracking-[0.16em] text-ink-muted uppercase">
                Recipient Net Amount
              </span>
              <span className="font-editorial mt-1.5 block text-2xl leading-none font-normal text-status-eligible tabular-nums">
                {storedReceipt
                  ? `${stroopsToDecimal(storedReceipt.actualRecipientNetStroops)} ${assetLabel}`
                  : "Check explorer effects"}
              </span>
            </div>
            <div className="p-6 sm:border-t sm:border-white/[0.07] lg:border-t-0">
              <span className="block text-[10px] font-medium tracking-[0.16em] text-ink-muted uppercase">
                Fee Charged
              </span>
              <span className="mt-2 block font-mono text-[13.5px] text-[#f2f0f7] tabular-nums">
                {verification.feeChargedStroops
                  ? `${stroopsToDecimal(verification.feeChargedStroops)} XLM`
                  : "N/A"}
              </span>
            </div>
          </div>
        </CardContent>
      </Card>

      {/* Operation-by-Operation Verification */}
      {verification.operationChecks.length > 0 ? (
        <Card className="overflow-hidden">
          <CardHeader>
            <CardTitle>Canonical 4-Operation Checks</CardTitle>
            <CardDescription>Decoded directly from on-ledger envelope XDR</CardDescription>
          </CardHeader>
          <CardContent className="p-0">
            <div className="divide-y divide-white/[0.07] border-t border-white/[0.07]">
              {verification.operationChecks.map((check) => (
                <div
                  key={check.index}
                  className="flex items-start gap-4 px-6 py-4 text-xs transition-colors hover:bg-white/[0.015]"
                >
                  {check.matched ? (
                    <CheckCircle2
                      className="mt-0.5 h-4 w-4 shrink-0 text-status-eligible"
                      aria-hidden="true"
                    />
                  ) : (
                    <XCircle
                      className="mt-0.5 h-4 w-4 shrink-0 text-status-blocked"
                      aria-hidden="true"
                    />
                  )}
                  <div className="min-w-0 space-y-1">
                    <p className="font-mono text-[13px] text-[#f2f0f7]">
                      Op #{check.index + 1}: {check.expectedType}
                    </p>
                    <p className="text-[13px] font-light text-[#a8a4b8]">{check.detail}</p>
                    <p className="font-mono text-[11px] text-ink-muted">
                      Source: {truncateMiddle(check.sourceAccount, 6, 6)} · Actual type:{" "}
                      {check.actualType}
                    </p>
                  </div>
                </div>
              ))}
            </div>
          </CardContent>
        </Card>
      ) : null}
    </div>
  );
}

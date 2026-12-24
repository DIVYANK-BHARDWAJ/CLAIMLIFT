import Link from "next/link";
import { ArrowLeft, CheckCircle2, ExternalLink, XCircle } from "lucide-react";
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
import { truncateMiddle } from "@/lib/utils";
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

  return (
    <div className="animate-fade-up space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <Link
            href="/receipts"
            className="mb-2 inline-flex items-center gap-1.5 text-xs font-medium text-ink-secondary hover:text-ink"
          >
            <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
            Back to Receipt Verifier
          </Link>
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-2xl font-bold tracking-tight text-ink">Public Recovery Receipt</h1>
            <Badge variant={STATUS_BADGE[verification.status]} className="font-mono">
              {verification.status}
            </Badge>
            <Badge variant="testnet">Testnet Only</Badge>
          </div>
          <p className="mt-1 font-mono text-xs break-all text-ink-muted">{verification.txHash}</p>
        </div>

        <a
          href={verification.explorerUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex h-9 shrink-0 items-center justify-center gap-1.5 rounded-xl border border-border-strong bg-[#17102a]/85 px-3.5 text-xs font-medium text-ink transition-colors hover:border-purple-400/45 hover:bg-[#21173b]"
        >
          View on Stellar Expert (Testnet)
          <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
        </a>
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
      <Card>
        <CardHeader>
          <CardTitle>Settlement Evidence</CardTitle>
          <CardDescription>
            Verified directly against Stellar Testnet Horizon — no private session or authentication
            data is exposed.
          </CardDescription>
        </CardHeader>
        <CardContent className="grid gap-4 text-xs sm:grid-cols-2 lg:grid-cols-3">
          <div>
            <span className="block text-[11px] text-ink-muted uppercase">Network</span>
            <span className="font-mono font-semibold text-ink">{verification.network}</span>
          </div>
          <div>
            <span className="block text-[11px] text-ink-muted uppercase">Ledger Sequence</span>
            <span className="font-mono font-semibold text-ink tabular-nums">
              {verification.ledgerSequence !== null ? `#${verification.ledgerSequence}` : "N/A"}
            </span>
          </div>
          <div>
            <span className="block text-[11px] text-ink-muted uppercase">Verified At</span>
            <span className="font-mono text-ink">{verification.verifiedAt}</span>
          </div>
          <div className="min-w-0">
            <span className="block text-[11px] text-ink-muted uppercase">Claimable Balance ID</span>
            <span
              className="block truncate font-mono text-ink"
              title={verification.balanceId ?? undefined}
            >
              {verification.balanceId ? truncateMiddle(verification.balanceId, 10, 10) : "N/A"}
            </span>
          </div>
          <div>
            <span className="block text-[11px] text-ink-muted uppercase">
              Provider XLM Contribution
            </span>
            <span className="font-mono font-semibold text-ink tabular-nums">
              {verification.xlmFundingStroops
                ? `${stroopsToDecimal(verification.xlmFundingStroops)} XLM`
                : "N/A"}
            </span>
          </div>
          <div>
            <span className="block text-[11px] text-ink-muted uppercase">
              Provider Compensation
            </span>
            <span className="font-mono font-semibold text-ink tabular-nums">
              {verification.providerCompensationStroops
                ? `${stroopsToDecimal(verification.providerCompensationStroops)} ${assetLabel}`
                : "N/A"}
            </span>
          </div>
          <div>
            <span className="block text-[11px] text-ink-muted uppercase">Gross Claimed</span>
            <span className="font-mono font-semibold text-ink tabular-nums">
              {storedReceipt
                ? `${stroopsToDecimal(storedReceipt.actualGrossClaimedStroops)} ${assetLabel}`
                : "Check explorer effects"}
            </span>
          </div>
          <div>
            <span className="block text-[11px] text-ink-muted uppercase">Recipient Net Amount</span>
            <span className="font-mono font-bold text-status-eligible tabular-nums">
              {storedReceipt
                ? `${stroopsToDecimal(storedReceipt.actualRecipientNetStroops)} ${assetLabel}`
                : "Check explorer effects"}
            </span>
          </div>
          <div>
            <span className="block text-[11px] text-ink-muted uppercase">Fee Charged</span>
            <span className="font-mono text-ink tabular-nums">
              {verification.feeChargedStroops
                ? `${stroopsToDecimal(verification.feeChargedStroops)} XLM`
                : "N/A"}
            </span>
          </div>
        </CardContent>
      </Card>

      {/* Operation-by-Operation Verification */}
      {verification.operationChecks.length > 0 ? (
        <Card>
          <CardHeader>
            <CardTitle>Canonical 4-Operation Checks</CardTitle>
            <CardDescription>Decoded directly from on-ledger envelope XDR</CardDescription>
          </CardHeader>
          <CardContent className="space-y-2.5">
            {verification.operationChecks.map((check) => (
              <div
                key={check.index}
                className="flex items-start gap-3 rounded-xl border border-border bg-[#0b0717]/70 p-3.5 text-xs"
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
                <div className="min-w-0 space-y-0.5">
                  <p className="font-mono font-semibold text-ink">
                    Op #{check.index + 1}: {check.expectedType}
                  </p>
                  <p className="text-ink-secondary">{check.detail}</p>
                  <p className="font-mono text-[11px] text-ink-muted">
                    Source: {truncateMiddle(check.sourceAccount, 6, 6)} · Actual type:{" "}
                    {check.actualType}
                  </p>
                </div>
              </div>
            ))}
          </CardContent>
        </Card>
      ) : null}
    </div>
  );
}

"use client";

import { useState, type FormEvent } from "react";
import {
  AlertCircle,
  CheckCircle2,
  Coins,
  Loader2,
  RefreshCw,
  Search,
  ShieldCheck,
} from "lucide-react";
import {
  Alert,
  Badge,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  type BadgeVariant,
} from "@/components/ui";
import type { RecoveryDisposition } from "@/domain";
import { formatApiError } from "@/lib/api-error";
import { stroopsToDecimal } from "@/lib/format-stroops";
import { truncateMiddle } from "@/lib/utils";
import type { AccountInspectionResponse, InspectedClaimItem } from "@/stellar";

const DISPOSITION_BADGE_VARIANT: Readonly<Record<RecoveryDisposition, BadgeVariant>> = {
  ELIGIBLE: "eligible",
  ORDINARY: "ordinary",
  BLOCKED: "blocked",
  UNSUPPORTED: "neutral",
  UNAVAILABLE: "testnet",
};

interface ApiErrorPayload {
  error?: {
    code?: string;
    message?: string;
    retryable?: boolean;
  };
}

function ClaimCard({ claim }: { claim: InspectedClaimItem }) {
  const eligibility = claim.eligibility;
  const dispositionVariant = eligibility
    ? DISPOSITION_BADGE_VARIANT[eligibility.disposition]
    : "neutral";

  return (
    <Card>
      <CardHeader className="pb-3">
        <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
          <div className="min-w-0 space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-mono text-lg font-bold tracking-tight text-ink tabular-nums">
                {claim.rawAmount} {claim.assetCode}
              </span>
              <Badge variant={dispositionVariant} className="font-mono">
                {eligibility ? eligibility.disposition : "UNSUPPORTED"}
              </Badge>
            </div>
            <p className="font-mono text-xs text-ink-muted" title={claim.balanceId}>
              Balance ID: {truncateMiddle(claim.balanceId, 10, 10)}
            </p>
          </div>
          {claim.amountStroops ? (
            <span className="shrink-0 rounded bg-surface-muted px-2 py-1 font-mono text-[11px] text-ink-secondary tabular-nums">
              {claim.amountStroops} stroops
            </span>
          ) : null}
        </div>
      </CardHeader>

      <CardContent className="space-y-4">
        <div className="grid gap-3 rounded-xl border border-border bg-[#0b0717]/65 p-3.5 text-xs sm:grid-cols-2 lg:grid-cols-4">
          <div>
            <span className="block text-[11px] font-medium text-ink-muted uppercase">Asset</span>
            <span className="font-mono font-medium text-ink">
              {claim.isNativeAsset ? "XLM (Native)" : claim.assetCode}
            </span>
          </div>
          <div className="min-w-0">
            <span className="block text-[11px] font-medium text-ink-muted uppercase">Issuer</span>
            {claim.assetIssuer ? (
              <span
                className="block truncate font-mono font-medium text-ink"
                title={claim.assetIssuer}
              >
                {truncateMiddle(claim.assetIssuer, 8, 8)}
              </span>
            ) : (
              <span className="text-ink-muted">Native Ledger Asset</span>
            )}
          </div>
          <div>
            <span className="block text-[11px] font-medium text-ink-muted uppercase">
              Claimants / Predicate
            </span>
            <span className="font-medium text-ink">
              {claim.claimantsCount} — {claim.predicateSummary}
            </span>
          </div>
          <div>
            <span className="block text-[11px] font-medium text-ink-muted uppercase">Sponsor</span>
            <span className="font-mono text-ink" title={claim.sponsor ?? undefined}>
              {claim.sponsor ? truncateMiddle(claim.sponsor, 6, 6) : "None reported"}
            </span>
          </div>
        </div>

        {eligibility ? (
          <div className="space-y-2.5 rounded-xl border border-border bg-[#0e091c]/80 p-4 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-mono text-[11px] font-semibold text-ink">
                {eligibility.reasonCode}
              </span>
              <span className="font-mono text-[11px] text-ink-muted">
                Policy: {eligibility.policyVersion}
              </span>
            </div>
            <p className="leading-5 text-ink-secondary">{eligibility.explanation}</p>
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-border pt-2 text-[11px] text-ink-muted">
              <span>
                Est. required XLM:{" "}
                <strong className="font-mono text-ink tabular-nums">
                  {stroopsToDecimal(eligibility.estimatedRequiredXlmStroops)} XLM
                </strong>
              </span>
              <span>
                Provider-funded route:{" "}
                <strong className="text-ink">
                  {eligibility.providerFundedRoutePermitted ? "Permitted" : "Not permitted"}
                </strong>
              </span>
            </div>
            {eligibility.requiredConditions.length > 0 ? (
              <ul className="list-disc space-y-1 pl-4 text-ink-secondary">
                {eligibility.requiredConditions.map((cond) => (
                  <li key={cond}>{cond}</li>
                ))}
              </ul>
            ) : null}
          </div>
        ) : (
          <Alert variant="warning" title="Outside Issued-Asset Recovery Scope">
            {claim.unsupportedReason}
          </Alert>
        )}
      </CardContent>
    </Card>
  );
}

export function ClaimInspector() {
  const [accountId, setAccountId] = useState("");
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<{ code: string; message: string; retryable: boolean } | null>(
    null,
  );
  const [result, setResult] = useState<AccountInspectionResponse | null>(null);

  async function runInspection(targetAccountId: string) {
    const trimmed = targetAccountId.trim();
    if (!trimmed) {
      setError({
        code: "MISSING_ACCOUNT_ID",
        message: "Enter a Stellar Testnet public key (starts with G) to inspect.",
        retryable: false,
      });
      return;
    }

    setIsLoading(true);
    setError(null);

    try {
      const response = await fetch("/api/v1/claims/inspect", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ accountId: trimmed }),
      });

      const payload = (await response.json()) as AccountInspectionResponse & ApiErrorPayload;

      if (!response.ok) {
        setResult(null);
        const formatted = formatApiError(
          response.status,
          payload,
          response.headers.get("Retry-After"),
          "Failed to inspect account on Stellar Testnet.",
        );
        setError({
          code: formatted.code,
          message: formatted.message,
          retryable: payload.error?.retryable ?? true,
        });
        return;
      }

      setResult(payload);
    } catch {
      setResult(null);
      setError({
        code: "NETWORK_ERROR",
        message: "Could not reach the CLAIMLIFT inspection API. Check connectivity and retry.",
        retryable: true,
      });
    } finally {
      setIsLoading(false);
    }
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void runInspection(accountId);
  }

  return (
    <div className="space-y-6">
      {/* Search Card */}
      <Card>
        <CardHeader>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <CardTitle>Read-Only Testnet Account Inspection</CardTitle>
            <Badge variant="testnet" className="font-mono uppercase">
              Horizon Testnet
            </Badge>
          </div>
          <CardDescription>
            Enter any Stellar Testnet public key (G...). Never enter a secret key (S...).
          </CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={handleSubmit} className="flex flex-col gap-3 sm:flex-row">
            <div className="relative flex-1">
              <Search
                className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-ink-muted"
                aria-hidden="true"
              />
              <input
                type="text"
                value={accountId}
                onChange={(e) => setAccountId(e.target.value)}
                placeholder="G... (56-character Stellar Testnet public key)"
                aria-label="Stellar Testnet public key"
                autoComplete="off"
                spellCheck={false}
                className="h-11 w-full rounded-xl border border-border-strong bg-[#0b0717]/80 pr-3 pl-9 font-mono text-xs text-white placeholder:font-sans placeholder:text-ink-muted focus:border-purple-400/70 focus:ring-2 focus:ring-purple-500/25 focus:outline-none sm:text-sm"
              />
            </div>
            <Button type="submit" size="lg" disabled={isLoading} className="h-11 shrink-0">
              {isLoading ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                  Inspecting...
                </>
              ) : (
                <>
                  <ShieldCheck className="h-4 w-4" aria-hidden="true" />
                  Inspect Account
                </>
              )}
            </Button>
          </form>
        </CardContent>
      </Card>

      {/* Error State */}
      {error ? (
        <Alert variant="danger" title={`Inspection Error (${error.code})`}>
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
            <span>{error.message}</span>
            {error.retryable ? (
              <Button
                variant="secondary"
                size="sm"
                onClick={() => void runInspection(accountId)}
                disabled={isLoading}
                className="w-fit"
              >
                <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                Retry
              </Button>
            ) : null}
          </div>
        </Alert>
      ) : null}

      {/* Initial Empty Prompt */}
      {!result && !error && !isLoading ? (
        <Card>
          <CardContent className="flex flex-col items-center justify-center py-12 text-center">
            <div className="flex h-12 w-12 items-center justify-center rounded-xl border border-purple-400/25 bg-purple-500/12 text-purple-300">
              <Coins className="h-5 w-5" aria-hidden="true" />
            </div>
            <h3 className="mt-3 text-sm font-semibold text-ink">No account inspected yet</h3>
            <p className="mt-1 max-w-md text-xs leading-5 text-ink-secondary">
              Paste a Stellar Testnet public key above to fetch live account balances, reserves, and
              pending claimable balances from Horizon Testnet. No mock data is shown as live ledger
              state.
            </p>
          </CardContent>
        </Card>
      ) : null}

      {/* Live Inspection Results */}
      {result ? (
        <div className="space-y-6">
          {/* Source & Freshness Metadata */}
          <div className="claimlift-glass flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border px-4 py-3 text-xs">
            <div className="flex flex-wrap items-center gap-2">
              <Badge variant="testnet" className="font-mono">
                {result.dataSource}
              </Badge>
              <Badge variant={result.isLedgerFresh ? "eligible" : "blocked"}>
                {result.isLedgerFresh ? "Fresh Ledger" : "Stale Ledger"}
              </Badge>
              <span className="font-mono text-ink-secondary tabular-nums">
                Ledger #{result.ledgerSequence}
              </span>
            </div>
            <div className="flex items-center gap-3 text-ink-muted">
              <span className="font-mono">{result.observedAt}</span>
              <Button
                variant="ghost"
                size="sm"
                onClick={() => void runInspection(result.account.accountId)}
                disabled={isLoading}
              >
                <RefreshCw
                  className={isLoading ? "h-3.5 w-3.5 animate-spin" : "h-3.5 w-3.5"}
                  aria-hidden="true"
                />
                Refresh
              </Button>
            </div>
          </div>

          {result.providerConnected ? (
            <Alert variant="success" title="Live Stellar Testnet Diagnosis">
              Provider availability verified for eligible recovery routes.
            </Alert>
          ) : (
            <Alert variant="info" title="Live Stellar Testnet Diagnosis">
              Read-only ledger diagnosis is live on Stellar Testnet. No active Testnet provider
              inventory is currently configured on this instance for paid quotes.
            </Alert>
          )}

          {/* Account Summary Grid */}
          <section
            aria-label="Account summary"
            className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4"
          >
            <Card>
              <CardContent className="p-4">
                <span className="text-[11px] font-medium text-ink-muted uppercase">
                  Account Status
                </span>
                <div className="mt-1.5 flex items-center gap-2">
                  {result.account.exists ? (
                    <>
                      <CheckCircle2 className="h-4 w-4 text-status-eligible" aria-hidden="true" />
                      <span className="text-sm font-semibold text-ink">Active on Testnet</span>
                    </>
                  ) : (
                    <>
                      <AlertCircle className="h-4 w-4 text-status-blocked" aria-hidden="true" />
                      <span className="text-sm font-semibold text-ink">Not Created</span>
                    </>
                  )}
                </div>
                <p
                  className="mt-1 truncate font-mono text-[11px] text-ink-muted"
                  title={result.account.accountId}
                >
                  {truncateMiddle(result.account.accountId, 8, 8)}
                </p>
              </CardContent>
            </Card>

            <Card>
              <CardContent className="p-4">
                <span className="text-[11px] font-medium text-ink-muted uppercase">
                  XLM Balance
                </span>
                <p className="mt-1.5 font-mono text-lg font-bold text-ink tabular-nums">
                  {stroopsToDecimal(result.account.xlmBalanceStroops)} XLM
                </p>
                <p className="mt-1 font-mono text-[11px] text-ink-muted tabular-nums">
                  Min reserve: {stroopsToDecimal(result.account.minimumReserveStroops)} XLM
                </p>
              </CardContent>
            </Card>

            <Card>
              <CardContent className="p-4">
                <span className="text-[11px] font-medium text-ink-muted uppercase">
                  Spendable XLM
                </span>
                <p className="mt-1.5 font-mono text-lg font-bold text-ink tabular-nums">
                  {stroopsToDecimal(result.account.spendableXlmStroops)} XLM
                </p>
                <p className="mt-1 text-[11px] text-ink-muted">
                  Above current minimum balance reserve
                </p>
              </CardContent>
            </Card>

            <Card>
              <CardContent className="p-4">
                <span className="text-[11px] font-medium text-ink-muted uppercase">
                  Trustlines / Sequence
                </span>
                <p className="mt-1.5 font-mono text-lg font-bold text-ink tabular-nums">
                  {result.account.trustlines.length} trustline
                  {result.account.trustlines.length === 1 ? "" : "s"}
                </p>
                <p className="mt-1 truncate font-mono text-[11px] text-ink-muted tabular-nums">
                  Seq: {result.account.sequence ?? "N/A"}
                </p>
              </CardContent>
            </Card>
          </section>

          {/* Claimable Balances List */}
          <section aria-label="Claimable balances" className="space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-lg font-semibold tracking-tight text-ink">
                Pending Claimable Balances ({result.claims.length})
              </h2>
              <span className="text-xs text-ink-muted">
                Read-only snapshot — does not prove settlement
              </span>
            </div>

            {result.claims.length === 0 ? (
              <Card>
                <CardContent className="py-10 text-center">
                  <p className="text-sm font-medium text-ink">
                    No pending claimable balances found
                  </p>
                  <p className="mt-1 text-xs text-ink-secondary">
                    Horizon Testnet returned zero claimable balances listing this account as a
                    claimant.
                  </p>
                </CardContent>
              </Card>
            ) : (
              <div className="space-y-4">
                {result.claims.map((claim) => (
                  <ClaimCard key={claim.balanceId} claim={claim} />
                ))}
              </div>
            )}
          </section>
        </div>
      ) : null}
    </div>
  );
}

"use client";

import { useEffect, useState, type FormEvent } from "react";
import Link from "next/link";
import {
  AlertCircle,
  ArrowUpRight,
  CheckCircle2,
  Coins,
  Loader2,
  RefreshCw,
  Search,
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
import { useWallet } from "@/lib/wallet";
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
    <Card className="overflow-hidden">
      <CardHeader className="pb-5">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <div className="min-w-0 space-y-1.5">
            <div className="flex flex-wrap items-center gap-3">
              <span className="font-editorial text-3xl leading-none font-normal text-[#f2f0f7] tabular-nums">
                {claim.rawAmount} {claim.assetCode}
              </span>
              <Badge variant={dispositionVariant} className="font-mono text-[10px]">
                {eligibility ? eligibility.disposition : "UNSUPPORTED"}
              </Badge>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <p className="font-mono text-[11.5px] text-ink-muted" title={claim.balanceId}>
                Balance ID: {truncateMiddle(claim.balanceId, 10, 10)}
              </p>
              <button
                type="button"
                onClick={() => void navigator.clipboard?.writeText(claim.balanceId)}
                className="rounded-md border border-white/10 bg-white/[0.04] px-2 py-0.5 text-[10px] text-ink-secondary transition hover:border-white/25 hover:text-white"
              >
                Copy ID
              </button>
              <Link
                href={`/recover?balanceId=${encodeURIComponent(claim.balanceId)}`}
                className="inline-flex items-center gap-1 rounded-md border border-white/15 bg-white/[0.06] px-2 py-0.5 text-[10px] font-medium text-white transition hover:border-white/35"
              >
                Recover
                <ArrowUpRight className="h-3 w-3" aria-hidden="true" />
              </Link>
            </div>
          </div>
          {claim.amountStroops ? (
            <span className="shrink-0 rounded-full border border-white/[0.08] bg-white/[0.02] px-3 py-1 font-mono text-[11px] text-ink-secondary tabular-nums">
              {claim.amountStroops} stroops
            </span>
          ) : null}
        </div>
      </CardHeader>

      <CardContent className="space-y-5">
        <div className="grid gap-5 border-t border-white/[0.07] pt-5 text-xs sm:grid-cols-2 lg:grid-cols-4">
          <div>
            <span className="block text-[10px] font-medium tracking-[0.16em] text-ink-muted uppercase">
              Asset
            </span>
            <span className="mt-1.5 block font-mono text-[13px] text-[#f2f0f7]">
              {claim.isNativeAsset ? "XLM (Native)" : claim.assetCode}
            </span>
          </div>
          <div className="min-w-0">
            <span className="block text-[10px] font-medium tracking-[0.16em] text-ink-muted uppercase">
              Issuer
            </span>
            {claim.assetIssuer ? (
              <span
                className="mt-1.5 block truncate font-mono text-[13px] text-[#f2f0f7]"
                title={claim.assetIssuer}
              >
                {truncateMiddle(claim.assetIssuer, 8, 8)}
              </span>
            ) : (
              <span className="mt-1.5 block text-[13px] text-ink-muted">Native Ledger Asset</span>
            )}
          </div>
          <div>
            <span className="block text-[10px] font-medium tracking-[0.16em] text-ink-muted uppercase">
              Claimants / Predicate
            </span>
            <span className="mt-1.5 block text-[13px] font-light text-[#e2dfea]">
              {claim.claimantsCount} — {claim.predicateSummary}
            </span>
          </div>
          <div>
            <span className="block text-[10px] font-medium tracking-[0.16em] text-ink-muted uppercase">
              Sponsor
            </span>
            <span
              className="mt-1.5 block font-mono text-[13px] text-[#f2f0f7]"
              title={claim.sponsor ?? undefined}
            >
              {claim.sponsor ? truncateMiddle(claim.sponsor, 6, 6) : "None reported"}
            </span>
          </div>
        </div>

        {eligibility ? (
          <div className="space-y-3 rounded-xl border border-white/[0.07] bg-white/[0.02] p-5 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-mono text-[11px] font-medium text-white">
                {eligibility.reasonCode}
              </span>
              <span className="font-mono text-[11px] text-ink-muted">
                Policy: {eligibility.policyVersion}
              </span>
            </div>
            <p className="text-[13px] leading-6 font-light text-ink-secondary">
              {eligibility.explanation}
            </p>
            <div className="flex flex-wrap items-center gap-x-6 gap-y-1.5 border-t border-white/[0.06] pt-3 text-[11.5px] text-ink-muted">
              <span>
                Est. required XLM:{" "}
                <strong className="font-mono font-medium text-[#f2f0f7] tabular-nums">
                  {stroopsToDecimal(eligibility.estimatedRequiredXlmStroops)} XLM
                </strong>
              </span>
              <span>
                Provider-funded route:{" "}
                <strong className="font-medium text-[#f2f0f7]">
                  {eligibility.providerFundedRoutePermitted ? "Permitted" : "Not permitted"}
                </strong>
              </span>
            </div>
            {eligibility.requiredConditions.length > 0 ? (
              <ul className="list-disc space-y-1.5 pl-4 font-light text-ink-secondary">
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
  const wallet = useWallet();
  const [accountId, setAccountId] = useState("");
  const [isLoading, setIsLoading] = useState(false);
  const [isCreatingDemo, setIsCreatingDemo] = useState(false);
  const [demoNotice, setDemoNotice] = useState<{ kind: "ok" | "err"; message: string } | null>(null);
  const [error, setError] = useState<{ code: string; message: string; retryable: boolean } | null>(
    null,
  );
  const [result, setResult] = useState<AccountInspectionResponse | null>(null);

  useEffect(() => {
    let cancelled = false;
    if (wallet.state.publicKey && !accountId) {
      const pk = wallet.state.publicKey;
      void Promise.resolve().then(() => {
        if (cancelled) return;
        setAccountId(pk);
        void runInspection(pk);
      });
    }
    return () => {
      cancelled = true;
    };
    // Auto-discover claims when wallet connects
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wallet.state.publicKey]);

  async function handleCreateDemoClaim() {
    if (!wallet.state.publicKey) {
      setDemoNotice({
        kind: "err",
        message: "Connect your Stellar Testnet wallet first.",
      });
      return;
    }

    setIsCreatingDemo(true);
    setDemoNotice(null);
    try {
      let activeSession = wallet.authSession;
      if (!activeSession) {
        activeSession = await wallet.authenticate();
        if (!activeSession) {
          setDemoNotice({
            kind: "err",
            message: "Wallet sign-in was cancelled or failed. Approve the sign-in prompt to mint CLDEMO.",
          });
          return;
        }
      }

      const csrfMatch = document.cookie.match(/(?:^|;\s*)claimlift_csrf=([^;]+)/);
      const csrfToken =
        activeSession.csrfToken ?? (csrfMatch ? decodeURIComponent(csrfMatch[1] ?? "") : "");
      const response = await fetch("/api/v1/demo/claim", {
        method: "POST",
        credentials: "same-origin",
        headers: {
          "Content-Type": "application/json",
          ...(csrfToken ? { "x-csrf-token": csrfToken } : {}),
        },
        body: JSON.stringify({}),
      });
      const payload = (await response.json()) as {
        balanceId?: string;
        assetCode?: string;
        amount?: string;
      } & ApiErrorPayload;

      if (!response.ok) {
        const formatted = formatApiError(
          response.status,
          payload,
          response.headers.get("Retry-After"),
          "Failed to create CLDEMO claimable balance.",
        );
        setDemoNotice({
          kind: "err",
          message:
            response.status === 429
              ? `${payload.error?.message ?? formatted.message} You can recover any existing pending claim below or try another Testnet wallet.`
              : formatted.message,
        });
        return;
      }

      setDemoNotice({
        kind: "ok",
        message: `Created ${payload.amount ?? "100"} ${payload.assetCode ?? "CLDEMO"} demo claim (${payload.balanceId?.slice(0, 12) ?? ""}...). Refreshing claims...`,
      });
      setAccountId(wallet.state.publicKey);
      await runInspection(wallet.state.publicKey);
    } catch {
      setDemoNotice({
        kind: "err",
        message: "Network error while requesting Testnet CLDEMO claim.",
      });
    } finally {
      setIsCreatingDemo(false);
    }
  }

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
    <div className="space-y-8">
      {/* Minimal Editorial Input Panel */}
      <Card>
        <CardHeader>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <CardTitle>Read-Only Testnet Account Inspection</CardTitle>
            <span className="inline-flex items-center gap-1.5 font-mono text-[10.5px] tracking-[0.14em] text-ink-muted uppercase">
              <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" aria-hidden="true" />
              Horizon Testnet
            </span>
          </div>
          <CardDescription>
            Enter any Stellar Testnet public key (G...). Never enter a secret key (S...).
          </CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={handleSubmit} className="flex flex-col gap-3 sm:flex-row">
            <div className="relative flex-1">
              <Search
                className="pointer-events-none absolute top-1/2 left-4 h-4 w-4 -translate-y-1/2 text-ink-muted"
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
                className="h-12 w-full rounded-full border border-white/[0.12] bg-[#050509] pr-4 pl-11 font-mono text-xs text-white placeholder:font-sans placeholder:text-ink-muted focus:border-[#9b6df6]/70 focus:ring-2 focus:ring-[#9b6df6]/20 focus:outline-none sm:text-[13px]"
              />
            </div>
            <button
              type="submit"
              disabled={isLoading}
              className="group inline-flex h-12 shrink-0 cursor-pointer items-center justify-center gap-3 rounded-full border border-white/18 bg-[#08080c] pr-6 pl-2 text-[13.5px] font-medium text-white transition-all duration-200 hover:border-white/35 hover:bg-[#11111a] disabled:cursor-not-allowed disabled:opacity-50"
            >
              <span className="flex h-8 w-8 items-center justify-center rounded-full bg-[#f3ece0] text-[#0b0a0e]">
                {isLoading ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                ) : (
                  <ArrowUpRight
                    className="h-4 w-4 transition-transform duration-200 group-hover:translate-x-[1px] group-hover:-translate-y-[1px]"
                    aria-hidden="true"
                  />
                )}
              </span>
              <span>{isLoading ? "Inspecting..." : "Inspect Account"}</span>
            </button>
          </form>
        </CardContent>
      </Card>

      {/* Error State */}
      {error ? (
        <Alert variant="danger" title={`Inspection Error (${error.code})`}>
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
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

      {/* Restrained Empty State */}
      {!result && !error && !isLoading ? (
        <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-white/[0.1] bg-white/[0.01] px-6 py-20 text-center">
          <div className="flex h-11 w-11 items-center justify-center rounded-full border border-white/[0.1] text-[#9b6df6]">
            <Coins className="h-5 w-5" aria-hidden="true" />
          </div>
          <h3 className="font-editorial mt-5 text-2xl text-[#f2f0f7]">No account inspected yet</h3>
          <p className="mt-2 max-w-md text-[13.5px] leading-6 font-light text-ink-muted">
            Paste a Stellar Testnet public key above to fetch live account balances, reserves, and
            pending claimable balances from Horizon Testnet. No mock data is shown as live ledger
            state.
          </p>
        </div>
      ) : null}

      {/* Live Inspection Results */}
      {result ? (
        <div className="space-y-8">
          {/* Source & Freshness Strip */}
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/[0.07] pb-4 text-xs">
            <div className="flex flex-wrap items-center gap-3">
              <Badge variant="testnet" className="font-mono text-[10px]">
                {result.dataSource}
              </Badge>
              <Badge
                variant={result.isLedgerFresh ? "eligible" : "blocked"}
                className="text-[10px]"
              >
                {result.isLedgerFresh ? "Fresh Ledger" : "Stale Ledger"}
              </Badge>
              <span className="font-mono text-ink-secondary tabular-nums">
                Ledger #{result.ledgerSequence}
              </span>
            </div>
            <div className="flex items-center gap-4 text-ink-muted">
              <span className="font-mono text-[11px]">{result.observedAt}</span>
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

          {/* Account Summary Row (Clean Hairline Separators instead of 4 boxy cards) */}
          <section
            aria-label="Account summary"
            className="grid gap-6 border-y border-white/[0.07] py-7 sm:grid-cols-2 lg:grid-cols-4 lg:divide-x lg:divide-white/[0.07]"
          >
            <div className="lg:pr-6">
              <span className="text-[10px] font-medium tracking-[0.2em] text-ink-muted uppercase">
                Account Status
              </span>
              <div className="mt-2.5 flex items-center gap-2">
                {result.account.exists ? (
                  <>
                    <CheckCircle2 className="h-4 w-4 text-status-eligible" aria-hidden="true" />
                    <span className="text-sm font-medium text-[#f2f0f7]">Active on Testnet</span>
                  </>
                ) : (
                  <>
                    <AlertCircle className="h-4 w-4 text-status-blocked" aria-hidden="true" />
                    <span className="text-sm font-medium text-[#f2f0f7]">Not Created</span>
                  </>
                )}
              </div>
              <p
                className="mt-1.5 truncate font-mono text-[11px] text-ink-muted"
                title={result.account.accountId}
              >
                {truncateMiddle(result.account.accountId, 8, 8)}
              </p>
            </div>

            <div className="lg:px-6">
              <span className="text-[10px] font-medium tracking-[0.2em] text-ink-muted uppercase">
                XLM Balance
              </span>
              <p className="mt-2 font-mono text-2xl font-medium text-white tabular-nums">
                {stroopsToDecimal(result.account.xlmBalanceStroops)}{" "}
                <span className="text-xs font-normal text-ink-muted">XLM</span>
              </p>
              <p className="mt-1 font-mono text-[11px] text-ink-muted tabular-nums">
                Min reserve: {stroopsToDecimal(result.account.minimumReserveStroops)} XLM
              </p>
            </div>

            <div className="lg:px-6">
              <span className="text-[10px] font-medium tracking-[0.2em] text-ink-muted uppercase">
                Spendable XLM
              </span>
              <p className="mt-2 font-mono text-2xl font-medium text-white tabular-nums">
                {stroopsToDecimal(result.account.spendableXlmStroops)}{" "}
                <span className="text-xs font-normal text-ink-muted">XLM</span>
              </p>
              <p className="mt-1 text-[11px] font-light text-ink-muted">
                Above current minimum balance reserve
              </p>
            </div>

            <div className="lg:pl-6">
              <span className="text-[10px] font-medium tracking-[0.2em] text-ink-muted uppercase">
                Trustlines / Sequence
              </span>
              <p className="mt-2 font-mono text-2xl font-medium text-white tabular-nums">
                {result.account.trustlines.length}{" "}
                <span className="text-xs font-normal text-ink-muted">
                  trustline{result.account.trustlines.length === 1 ? "" : "s"}
                </span>
              </p>
              <p className="mt-1 truncate font-mono text-[11px] text-ink-muted tabular-nums">
                Seq: {result.account.sequence ?? "N/A"}
              </p>
            </div>
          </section>

          {/* Claimable Balances List */}
          <section aria-label="Claimable balances" className="space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="font-editorial text-3xl text-[#f2f0f7]">
                  Pending Claimable Balances{" "}
                  <span className="font-mono text-lg text-ink-muted">({result.claims.length})</span>
                </h2>
                <span className="text-xs font-light text-ink-muted">
                  Read-only snapshot — does not prove settlement
                </span>
              </div>
              {wallet.state.publicKey ? (
                <button
                  type="button"
                  onClick={() => void handleCreateDemoClaim()}
                  disabled={isCreatingDemo}
                  className="inline-flex items-center gap-2 rounded-full border border-white/15 bg-white/[0.06] px-4 py-2 text-xs font-medium text-white transition hover:border-white/30 disabled:opacity-50"
                >
                  {isCreatingDemo ? (
                    <>
                      <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                      Minting CLDEMO...
                    </>
                  ) : (
                    <>
                      <Coins className="h-3.5 w-3.5" aria-hidden="true" />
                      Create Testnet Demo Claim (CLDEMO)
                    </>
                  )}
                </button>
              ) : null}
            </div>

            {demoNotice ? (
              <div
                className={`rounded-xl border px-4 py-3 text-xs ${
                  demoNotice.kind === "ok"
                    ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-200"
                    : "border-rose-500/30 bg-rose-500/10 text-rose-200"
                }`}
              >
                {demoNotice.message}
              </div>
            ) : null}

            {result.claims.length === 0 ? (
              <div className="rounded-2xl border border-dashed border-white/[0.1] px-6 py-14 text-center">
                <p className="font-editorial text-2xl text-[#f2f0f7]">
                  No pending claimable balances found
                </p>
                <p className="mt-1.5 text-[13px] font-light text-ink-muted">
                  Horizon Testnet returned zero claimable balances listing this account as a
                  claimant.
                </p>
                <div className="mt-5 flex flex-wrap items-center justify-center gap-3">
                  <Link
                    href="/receipts/ff3637c04167ad408c31ed9fa059456012eb8a0928327a761c81eccb73fc5dfb"
                    className="inline-flex items-center gap-1.5 rounded-full border border-white/15 bg-white/[0.04] px-4 py-2 text-xs text-white transition hover:border-white/30"
                  >
                    View Verified Testnet Receipt
                    <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
                  </Link>
                </div>
              </div>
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

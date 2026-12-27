"use client";

import { useEffect, useState, type FormEvent } from "react";
import {
  ArrowUpRight,
  CheckCircle2,
  Clock,
  Loader2,
  RefreshCw,
  Send,
  ShieldCheck,
  Wallet,
  XCircle,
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
} from "@/components/ui";
import { STELLAR_TESTNET_PASSPHRASE } from "@/config/env";
import type { StoredRecoveryAttempt, StoredRecoveryQuote } from "@/core";
import type { AttemptStatus, RecoveryReceipt } from "@/domain";
import { stroopsToDecimal } from "@/lib/format-stroops";
import { formatApiError } from "@/lib/api-error";
import { truncateMiddle } from "@/lib/utils";
import { useWallet } from "@/lib/wallet";

const LIFECYCLE_STEPS: readonly AttemptStatus[] = [
  "QUOTED",
  "ACCEPTED",
  "DRAFTED",
  "RECIPIENT_SIGNED",
  "PROVIDER_SIGNED",
  "SUBMITTED",
  "CONFIRMED",
];

function useExpiryCountdown(expiresAt: string | null): string | null {
  const [nowMs, setNowMs] = useState<number | null>(null);

  useEffect(() => {
    if (!expiresAt) return;
    const id = window.setInterval(() => {
      setNowMs(Date.now());
    }, 1000);
    return () => window.clearInterval(id);
  }, [expiresAt]);

  if (!expiresAt || nowMs === null) {
    return null;
  }

  const diffMs = Date.parse(expiresAt) - nowMs;
  if (Number.isNaN(diffMs)) {
    return null;
  }
  if (diffMs <= 0) {
    return "Expired";
  }
  const totalSeconds = Math.floor(diffMs / 1000);
  const mins = Math.floor(totalSeconds / 60);
  const secs = totalSeconds % 60;
  return `${mins}m ${String(secs).padStart(2, "0")}s`;
}

interface ApiErrorShape {
  error?: { code?: string; message?: string; retryable?: boolean };
}

export function RecoveryWorkspace() {
  const wallet = useWallet();
  const [balanceId, setBalanceId] = useState("");
  const [discoveredClaims, setDiscoveredClaims] = useState<
    readonly {
      readonly balanceId: string;
      readonly assetCode: string;
      readonly rawAmount: string;
    }[]
  >([]);
  const [quote, setQuote] = useState<StoredRecoveryQuote | null>(null);
  const [attempt, setAttempt] = useState<StoredRecoveryAttempt | null>(null);
  const [receipt, setReceipt] = useState<RecoveryReceipt | null>(null);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [selfRecoveryResult, setSelfRecoveryResult] = useState<{
    readonly route: string;
    readonly txHash: string;
    readonly ledgerSequence?: number | null;
    readonly status: string;
  } | null>(null);
  const [error, setError] = useState<{ code: string; message: string } | null>(null);

  useEffect(() => {
    let active = true;
    const params = new URLSearchParams(window.location.search);
    const paramBalanceId = params.get("balanceId")?.trim();
    if (paramBalanceId) {
      void Promise.resolve().then(() => {
        if (active) setBalanceId(paramBalanceId);
      });
    }
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    const pk = wallet.state.publicKey;
    if (!pk) {
      return;
    }
    let active = true;
    fetch(`/api/v1/claims?accountId=${encodeURIComponent(pk)}`, { cache: "no-store" })
      .then((res) => (res.ok ? res.json() : null))
      .then(
        (
          data: {
            claims?: readonly { balanceId: string; assetCode: string; rawAmount: string }[];
          } | null,
        ) => {
          if (!active || !data?.claims) return;
          setDiscoveredClaims(data.claims);
          if (data.claims.length > 0) {
            setBalanceId((prev) => (prev.trim() ? prev : data.claims![0]!.balanceId));
          }
        },
      )
      .catch(() => {
        // Ignore auto-discovery background errors
      });
    return () => {
      active = false;
    };
  }, [wallet.state.publicKey]);

  const countdown = useExpiryCountdown(quote?.expiresAt ?? null);
  const currentStepIndex = attempt ? LIFECYCLE_STEPS.indexOf(attempt.status) : quote ? 0 : -1;

  async function runSelfRecovery() {
    const accountId = wallet.state.publicKey;
    if (!accountId) {
      setError({
        code: "WALLET_NOT_CONNECTED",
        message: "Connect your Stellar Testnet wallet before claiming.",
      });
      return;
    }
    if (!balanceId.trim()) {
      setError({
        code: "INVALID_REQUEST",
        message: "Enter or select a claimable balance ID.",
      });
      return;
    }

    setBusyAction("self");
    setError(null);
    setSelfRecoveryResult(null);
    setQuote(null);
    setAttempt(null);
    setReceipt(null);

    try {
      let activeSession = wallet.authSession;
      if (!activeSession || activeSession.publicKey !== accountId) {
        activeSession = await wallet.authenticate();
      }
      if (!activeSession) {
        setError({
          code: "AUTH_REQUIRED",
          message: "Authenticate with your Stellar Testnet wallet to claim.",
        });
        return;
      }

      const csrfHeaders = activeSession.csrfToken
        ? { "x-csrf-token": activeSession.csrfToken }
        : {};

      const draftRes = await fetch("/api/v1/claims/self-recovery-draft", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...csrfHeaders },
        credentials: "same-origin",
        body: JSON.stringify({
          balanceId: balanceId.trim(),
          idempotencyKey: crypto.randomUUID(),
        }),
      });
      const draftData = (await draftRes.json()) as {
        attemptId?: string;
        route?: string;
        xdr?: string;
      } & ApiErrorShape;
      if (!draftRes.ok || !draftData.xdr || !draftData.attemptId) {
        setError(
          formatApiError(
            draftRes.status,
            draftData,
            draftRes.headers.get("Retry-After"),
            "Self-recovery draft failed (if XLM is low, use Request Quote instead).",
          ),
        );
        return;
      }

      const signed = await wallet.signTransaction({
        xdr: draftData.xdr,
        networkPassphrase: STELLAR_TESTNET_PASSPHRASE,
        address: accountId,
      });

      const subRes = await fetch("/api/v1/claims/self-recovery-submit", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...csrfHeaders },
        credentials: "same-origin",
        body: JSON.stringify({
          attemptId: draftData.attemptId,
          balanceId: balanceId.trim(),
          signedTxXdr: signed.signedTxXdr,
        }),
      });
      const subData = (await subRes.json()) as {
        route?: string;
        txHash?: string;
        ledgerSequence?: number | null;
        status?: string;
      } & ApiErrorShape;

      if (!subRes.ok || !subData.txHash) {
        setError(
          formatApiError(
            subRes.status,
            subData,
            subRes.headers.get("Retry-After"),
            "Self-recovery submission failed.",
          ),
        );
        return;
      }

      setSelfRecoveryResult({
        route: subData.route ?? draftData.route ?? "SELF_RECOVERY",
        txHash: subData.txHash,
        ledgerSequence: subData.ledgerSequence ?? null,
        status: subData.status ?? "CONFIRMED",
      });
    } catch {
      setError({
        code: "SELF_RECOVERY_FAILED",
        message: "Self-recovery signing or submission failed.",
      });
    } finally {
      setBusyAction(null);
    }
  }

  async function requestQuote(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const accountId = wallet.state.publicKey;
    if (!accountId) {
      setError({
        code: "WALLET_NOT_CONNECTED",
        message: "Connect your Stellar Testnet wallet before requesting a recovery quote.",
      });
      return;
    }
    if (!balanceId.trim()) {
      setError({
        code: "INVALID_REQUEST",
        message: "Enter a claimable balance ID to request a recovery quote.",
      });
      return;
    }

    setBusyAction("quote");
    setError(null);
    setQuote(null);
    setAttempt(null);
    setReceipt(null);

    try {
      let activeSession = wallet.authSession;
      if (!activeSession || activeSession.publicKey !== accountId) {
        activeSession = await wallet.authenticate();
      }
      if (!activeSession) {
        setError({
          code: "AUTH_REQUIRED",
          message: "Authenticate with your Stellar Testnet wallet to request a quote.",
        });
        return;
      }

      const response = await fetch("/api/v1/quotes", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(activeSession.csrfToken ? { "x-csrf-token": activeSession.csrfToken } : {}),
        },
        credentials: "same-origin",
        body: JSON.stringify({
          accountId,
          balanceId: balanceId.trim(),
        }),
      });
      const data = (await response.json()) as StoredRecoveryQuote & ApiErrorShape;
      if (!response.ok) {
        if (response.status === 401) {
          wallet.clearAuthSession();
        }
        setError(
          formatApiError(
            response.status,
            data,
            response.headers.get("Retry-After"),
            "Unable to create recovery quote.",
          ),
        );
        return;
      }
      setQuote(data);
    } catch {
      setError({
        code: "NETWORK_ERROR",
        message: "Failed to reach the CLAIMLIFT quote API.",
      });
    } finally {
      setBusyAction(null);
    }
  }

  async function acceptAndDraft() {
    if (!quote) return;
    setBusyAction("draft");
    setError(null);

    try {
      const csrfHeaders: Record<string, string> = wallet.authSession?.csrfToken
        ? { "x-csrf-token": wallet.authSession.csrfToken }
        : {};

      const createRes = await fetch("/api/v1/attempts", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...csrfHeaders },
        credentials: "same-origin",
        body: JSON.stringify({
          idempotencyKey: `idem_${quote.quoteId}`,
          quoteId: quote.quoteId,
          recipientPublicKey: quote.recipientPublicKey,
          balanceId: quote.balanceId,
          assetCode: quote.asset.code,
          assetIssuer: quote.asset.issuer,
        }),
      });
      const created = (await createRes.json()) as StoredRecoveryAttempt & ApiErrorShape;
      if (!createRes.ok) {
        setError(
          formatApiError(
            createRes.status,
            created,
            createRes.headers.get("Retry-After"),
            "Failed to accept quote.",
          ),
        );
        return;
      }
      setAttempt(created);

      const draftRes = await fetch(`/api/v1/attempts/${created.attemptId}/draft`, {
        method: "POST",
        headers: csrfHeaders,
        credentials: "same-origin",
      });
      const drafted = (await draftRes.json()) as StoredRecoveryAttempt & ApiErrorShape;
      if (!draftRes.ok) {
        setError(
          formatApiError(
            draftRes.status,
            drafted,
            draftRes.headers.get("Retry-After"),
            "Failed to draft recovery transaction.",
          ),
        );
        return;
      }
      setAttempt(drafted);
    } catch {
      setError({ code: "NETWORK_ERROR", message: "Network error while accepting/drafting." });
    } finally {
      setBusyAction(null);
    }
  }

  async function signWithWalletAndProvider() {
    if (!attempt?.draftTxXdr) return;
    setBusyAction("sign");
    setError(null);

    try {
      const signed = await wallet.signTransaction({
        xdr: attempt.draftTxXdr,
        networkPassphrase: STELLAR_TESTNET_PASSPHRASE,
        address: attempt.recipientPublicKey,
      });

      const res = await fetch(`/api/v1/attempts/${attempt.attemptId}/sign`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(wallet.authSession?.csrfToken
            ? { "x-csrf-token": wallet.authSession.csrfToken }
            : {}),
        },
        credentials: "same-origin",
        body: JSON.stringify({
          signedTxXdr: signed.signedTxXdr,
          networkPassphrase: STELLAR_TESTNET_PASSPHRASE,
        }),
      });
      const data = (await res.json()) as StoredRecoveryAttempt & ApiErrorShape;
      if (!res.ok) {
        setError(
          formatApiError(
            res.status,
            data,
            res.headers.get("Retry-After"),
            "Dual-signature coordination failed.",
          ),
        );
        return;
      }
      setAttempt(data);
    } catch (err) {
      setError({
        code: "WALLET_SIGNING_FAILED",
        message: err instanceof Error ? err.message : "Wallet signing was cancelled or failed.",
      });
    } finally {
      setBusyAction(null);
    }
  }

  async function submitOrReconcile(mode: "submit" | "reconcile") {
    if (!attempt) return;
    setBusyAction(mode);
    setError(null);

    try {
      const res = await fetch(`/api/v1/attempts/${attempt.attemptId}/${mode}`, {
        method: "POST",
        headers: wallet.authSession?.csrfToken
          ? { "x-csrf-token": wallet.authSession.csrfToken }
          : {},
        credentials: "same-origin",
      });
      const data = (await res.json()) as {
        attempt?: StoredRecoveryAttempt;
        receipt?: RecoveryReceipt | null;
      } & ApiErrorShape;

      if (!res.ok || !data.attempt) {
        setError(
          formatApiError(
            res.status,
            data,
            res.headers.get("Retry-After"),
            `Failed to ${mode} recovery attempt.`,
          ),
        );
        return;
      }

      setAttempt(data.attempt);
      if (data.receipt) {
        setReceipt(data.receipt);
      }
    } catch {
      setError({
        code: "NETWORK_ERROR",
        message: `Network error during ${mode}. Reconcile by expected transaction hash before retrying.`,
      });
    } finally {
      setBusyAction(null);
    }
  }

  async function cancelCurrentAttempt() {
    if (!attempt) return;
    setBusyAction("cancel");
    setError(null);
    try {
      const res = await fetch(`/api/v1/attempts/${attempt.attemptId}/cancel`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(wallet.authSession?.csrfToken
            ? { "x-csrf-token": wallet.authSession.csrfToken }
            : {}),
        },
        credentials: "same-origin",
        body: JSON.stringify({ reason: "Cancelled by user in recovery workspace." }),
      });
      const data = (await res.json()) as StoredRecoveryAttempt & ApiErrorShape;
      if (!res.ok) {
        setError(
          formatApiError(
            res.status,
            data,
            res.headers.get("Retry-After"),
            "Could not cancel attempt.",
          ),
        );
        return;
      }
      setAttempt(data);
    } finally {
      setBusyAction(null);
    }
  }

  return (
    <div className="space-y-8">
      <Alert variant="warning" title="Stellar Testnet Recovery & Signature Disclosure">
        Recovery runs exclusively on Stellar Testnet (Mainnet is unsupported). No secret key is ever
        requested. Provider-funded XLM is an outright transfer—not native reserve sponsorship—and
        you must review the exact operations before approving a wallet signature.
      </Alert>

      {/* Step 1: Request Quote */}
      <Card>
        <CardHeader>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <CardTitle>Request Recovery Quote</CardTitle>
            <Badge
              variant={wallet.state.connected ? "eligible" : "neutral"}
              className="font-mono text-[10px]"
            >
              {wallet.state.connected && wallet.state.publicKey
                ? `Wallet: ${truncateMiddle(wallet.state.publicKey, 5, 5)}`
                : "Wallet Disconnected"}
            </Badge>
          </div>
          <CardDescription>
            Quotes bind to your connected Testnet wallet, exact claimable balance ID, asset issuer,
            and policy expiry.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          {discoveredClaims.length > 0 ? (
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-[11px] text-ink-muted">Discovered claims:</span>
              {discoveredClaims.map((c) => (
                <button
                  key={c.balanceId}
                  type="button"
                  onClick={() => setBalanceId(c.balanceId)}
                  className={`rounded-full border px-3 py-1 font-mono text-[11px] transition ${
                    balanceId === c.balanceId
                      ? "border-[#9b6df6] bg-[#9b6df6]/20 text-white"
                      : "border-white/12 bg-white/[0.03] text-ink-secondary hover:border-white/30 hover:text-white"
                  }`}
                >
                  {c.rawAmount} {c.assetCode} ({truncateMiddle(c.balanceId, 6, 6)})
                </button>
              ))}
            </div>
          ) : null}
          <form onSubmit={requestQuote} className="flex flex-col gap-3 sm:flex-row">
            <input
              type="text"
              value={balanceId}
              onChange={(e) => setBalanceId(e.target.value)}
              placeholder="Claimable balance ID (hex)"
              aria-label="Claimable balance ID"
              autoComplete="off"
              spellCheck={false}
              className="h-12 flex-1 rounded-full border border-white/[0.12] bg-[#050509] px-5 font-mono text-xs text-white placeholder:font-sans placeholder:text-ink-muted focus:border-[#9b6df6]/70 focus:ring-2 focus:ring-[#9b6df6]/20 focus:outline-none sm:text-[13px]"
            />
            <button
              type="submit"
              disabled={busyAction !== null || !wallet.state.connected}
              className="group inline-flex h-12 shrink-0 cursor-pointer items-center justify-center gap-3 rounded-full border border-white/18 bg-[#08080c] pr-6 pl-2 text-[13.5px] font-medium text-white transition-all duration-200 hover:border-white/35 hover:bg-[#11111a] disabled:cursor-not-allowed disabled:opacity-45"
            >
              <span className="flex h-8 w-8 items-center justify-center rounded-full bg-[#f3ece0] text-[#0b0a0e]">
                {busyAction === "quote" ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                ) : (
                  <ArrowUpRight className="h-4 w-4" aria-hidden="true" />
                )}
              </span>
              <span>Request Quote (Route C)</span>
            </button>
            <button
              type="button"
              onClick={() => void runSelfRecovery()}
              disabled={busyAction !== null || !wallet.state.connected}
              className="inline-flex h-12 shrink-0 cursor-pointer items-center justify-center gap-2 rounded-full border border-white/18 bg-white/[0.06] px-5 text-[13.5px] font-medium text-white transition-all duration-200 hover:border-white/35 hover:bg-white/[0.12] disabled:cursor-not-allowed disabled:opacity-45"
            >
              {busyAction === "self" ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
              ) : (
                <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
              )}
              <span>Self-Claim (Route A/B, 0 Fee)</span>
            </button>
          </form>
        </CardContent>
      </Card>

      {selfRecoveryResult ? (
        <Alert
          variant="success"
          title={`Self-Recovery ${selfRecoveryResult.status} (${selfRecoveryResult.route})`}
        >
          <div className="space-y-1 text-xs">
            <p className="font-mono break-all">Tx Hash: {selfRecoveryResult.txHash}</p>
            {selfRecoveryResult.ledgerSequence ? (
              <p>Ledger: #{selfRecoveryResult.ledgerSequence}</p>
            ) : null}
            <p>
              <a
                href={`/receipts/${selfRecoveryResult.txHash}`}
                className="underline hover:text-white"
              >
                View Verified Public Receipt →
              </a>
            </p>
          </div>
        </Alert>
      ) : null}

      {error ? (
        <Alert variant="danger" title={`Error (${error.code})`}>
          {error.message}
        </Alert>
      ) : null}

      {/* Lifecycle Progress */}
      {quote || attempt ? (
        <Card>
          <CardHeader>
            <CardTitle>Recovery Lifecycle</CardTitle>
            <CardDescription>
              Authoritative state transitions enforced by the domain state machine
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="flex flex-wrap gap-2">
              {LIFECYCLE_STEPS.map((step, idx) => {
                const completed = attempt?.status === "CONFIRMED" || idx < currentStepIndex;
                const active = attempt?.status === step || (!attempt && step === "QUOTED");
                return (
                  <Badge
                    key={step}
                    variant={completed ? "eligible" : active ? "brand" : "neutral"}
                    className="font-mono text-[10px]"
                  >
                    {step}
                  </Badge>
                );
              })}
              {attempt?.status === "UNKNOWN" ? (
                <Badge variant="testnet" className="font-mono text-[10px]">
                  UNKNOWN (Reconcile Required)
                </Badge>
              ) : null}
              {attempt?.status === "FAILED" ||
              attempt?.status === "CANCELLED" ||
              attempt?.status === "REJECTED" ||
              attempt?.status === "EXPIRED" ? (
                <Badge variant="blocked" className="font-mono text-[10px]">
                  {attempt.status}
                </Badge>
              ) : null}
            </div>

            {attempt?.expectedTxHash ? (
              <p className="rounded-xl border border-white/[0.08] bg-white/[0.02] px-4 py-3 font-mono text-[11px] break-all text-ink-secondary">
                Expected TX Hash (persisted before broadcast): {attempt.expectedTxHash}
              </p>
            ) : null}
          </CardContent>
        </Card>
      ) : null}

      {/* Quote Breakdown & Actions */}
      {quote ? (
        <Card>
          <CardHeader>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <CardTitle>Quote Breakdown ({quote.asset.code})</CardTitle>
              <Badge variant={countdown === "Expired" ? "blocked" : "testnet"}>
                <Clock className="h-3 w-3" aria-hidden="true" />
                {countdown ?? "Loading expiry..."}
              </Badge>
            </div>
            <CardDescription>
              Mechanism:{" "}
              <span className="font-mono text-ink-secondary">
                {quote.breakdown.fundingMechanism}
              </span>{" "}
              (outright XLM transfer — not native reserve sponsorship)
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-6">
            <div className="grid gap-6 border-y border-white/[0.07] py-6 text-xs sm:grid-cols-2 lg:grid-cols-3">
              <div>
                <span className="block text-[10px] tracking-[0.18em] text-ink-muted uppercase">
                  Gross Claim
                </span>
                <span className="mt-1.5 block font-mono text-lg font-medium text-white tabular-nums">
                  {stroopsToDecimal(quote.breakdown.grossClaimAmountStroops)} {quote.asset.code}
                </span>
              </div>
              <div>
                <span className="block text-[10px] tracking-[0.18em] text-ink-muted uppercase">
                  Provider XLM Funding
                </span>
                <span className="mt-1.5 block font-mono text-lg font-medium text-white tabular-nums">
                  {stroopsToDecimal(quote.breakdown.xlmFundingStroops)} XLM
                </span>
              </div>
              <div>
                <span className="block text-[10px] tracking-[0.18em] text-ink-muted uppercase">
                  Provider Compensation
                </span>
                <span className="mt-1.5 block font-mono text-lg font-medium text-white tabular-nums">
                  {stroopsToDecimal(quote.breakdown.providerCompensationStroops)} {quote.asset.code}
                </span>
              </div>
              <div>
                <span className="block text-[10px] tracking-[0.18em] text-ink-muted uppercase">
                  Expected Net Recipient
                </span>
                <span className="mt-1.5 block font-mono text-lg font-medium text-emerald-300 tabular-nums">
                  {stroopsToDecimal(quote.breakdown.expectedNetAssetAmountStroops)}{" "}
                  {quote.asset.code}
                </span>
              </div>
              <div>
                <span className="block text-[10px] tracking-[0.18em] text-ink-muted uppercase">
                  Est. Network Fee
                </span>
                <span className="mt-1.5 block font-mono text-lg font-medium text-white tabular-nums">
                  {stroopsToDecimal(quote.breakdown.estimatedNetworkFeeStroops)} XLM
                </span>
              </div>
              <div>
                <span className="block text-[10px] tracking-[0.18em] text-ink-muted uppercase">
                  Remaining Spendable XLM
                </span>
                <span className="mt-1.5 block font-mono text-lg font-medium text-white tabular-nums">
                  {stroopsToDecimal(quote.breakdown.expectedRemainingSpendableXlmStroops)} XLM
                </span>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-3">
              {!attempt ? (
                <Button
                  size="lg"
                  onClick={() => void acceptAndDraft()}
                  disabled={busyAction !== null}
                >
                  {busyAction === "draft" ? (
                    <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                  ) : (
                    <ShieldCheck className="h-4 w-4" aria-hidden="true" />
                  )}
                  Accept Quote & Draft TX
                </Button>
              ) : null}

              {attempt?.status === "DRAFTED" ? (
                <div
                  data-testid="pre-sign-operations"
                  className="w-full rounded-2xl border border-white/[0.1] bg-white/[0.02] p-5 text-xs"
                >
                  <p className="text-[13px] font-medium text-white">
                    Review Canonical Operations Before Wallet Signing
                  </p>
                  <ol className="mt-3 list-decimal space-y-1.5 pl-4 font-light leading-5 text-ink-secondary">
                    <li>
                      Provider sends{" "}
                      <span className="font-mono text-ink">
                        {stroopsToDecimal(quote.breakdown.xlmFundingStroops)} XLM
                      </span>{" "}
                      to your Testnet account (outright XLM transfer, not reserve sponsorship).
                    </li>
                    <li>
                      Your account establishes a trustline (<code>changeTrust</code>) for{" "}
                      <span className="font-mono text-ink">{quote.asset.code}</span>.
                    </li>
                    <li>
                      Your account claims claimable balance{" "}
                      <span className="font-mono text-ink">
                        {truncateMiddle(quote.balanceId, 8, 8)}
                      </span>
                      .
                    </li>
                    <li>
                      Your account pays provider compensation of{" "}
                      <span className="font-mono text-ink">
                        {stroopsToDecimal(quote.breakdown.providerCompensationStroops)}{" "}
                        {quote.asset.code}
                      </span>
                      .
                    </li>
                  </ol>
                  <p className="mt-3 text-[11px] text-ink-muted">
                    Approve only this exact transaction in your wallet extension. No secret key is
                    ever requested.
                  </p>
                </div>
              ) : null}

              {attempt?.status === "UNKNOWN" || attempt?.status === "SUBMITTED" ? (
                <Alert
                  variant="warning"
                  title="Pending / UNKNOWN Submission — Do Not Retry Blindly"
                >
                  Do not submit a duplicate transaction after an unresolved timeout. Reconcile using
                  the persisted expected transaction hash to confirm whether Stellar Testnet settled
                  or rejected the transaction.
                </Alert>
              ) : null}

              {attempt?.status === "FAILED" || attempt?.status === "REJECTED" ? (
                <Alert variant="danger" title={`Settlement ${attempt.status}`}>
                  This attempt did not settle on Stellar Testnet. Re-inspect the claimable balance
                  before starting a safe new quote.
                </Alert>
              ) : null}

              {attempt?.status === "DRAFTED" ? (
                <Button
                  size="lg"
                  onClick={() => void signWithWalletAndProvider()}
                  disabled={busyAction !== null}
                >
                  {busyAction === "sign" ? (
                    <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                  ) : (
                    <Wallet className="h-4 w-4" aria-hidden="true" />
                  )}
                  Sign with Wallet & Co-Sign
                </Button>
              ) : null}

              {attempt?.status === "PROVIDER_SIGNED" ? (
                <Button
                  size="lg"
                  onClick={() => void submitOrReconcile("submit")}
                  disabled={busyAction !== null}
                >
                  {busyAction === "submit" ? (
                    <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                  ) : (
                    <Send className="h-4 w-4" aria-hidden="true" />
                  )}
                  Submit & Verify on Testnet
                </Button>
              ) : null}

              {attempt?.status === "UNKNOWN" || attempt?.status === "SUBMITTED" ? (
                <Button
                  variant="secondary"
                  size="lg"
                  onClick={() => void submitOrReconcile("reconcile")}
                  disabled={busyAction !== null}
                >
                  <RefreshCw className="h-4 w-4" aria-hidden="true" />
                  Reconcile by TX Hash
                </Button>
              ) : null}

              {attempt && (attempt.status === "QUOTED" || attempt.status === "DRAFTED") ? (
                <Button
                  variant="ghost"
                  onClick={() => void cancelCurrentAttempt()}
                  disabled={busyAction !== null}
                >
                  <XCircle className="h-4 w-4" aria-hidden="true" />
                  Cancel
                </Button>
              ) : null}
            </div>
          </CardContent>
        </Card>
      ) : null}

      {/* Verified or Mismatched Receipt — ONLY rendered after independent ledger verification */}
      {receipt && attempt?.status === "CONFIRMED" ? (
        receipt.verificationStatus === "VERIFIED" ? (
          <Alert variant="success" title="Settlement Independently Verified on Stellar Testnet">
            <div className="mt-1 space-y-1 text-xs">
              <p className="flex items-center gap-1.5 font-medium">
                <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                Receipt {receipt.receiptId} — Ledger #{receipt.ledgerSequence}
              </p>
              <p className="font-mono break-all">TX Hash: {receipt.txHash}</p>
              <p className="font-mono">
                Net Received: {stroopsToDecimal(receipt.actualRecipientNetStroops)}{" "}
                {receipt.asset.code}
              </p>
            </div>
          </Alert>
        ) : (
          <Alert variant="danger" title={`Receipt Verification ${receipt.verificationStatus}`}>
            Actual Stellar Testnet ledger effects did not match the expected quote terms. Do not
            treat this receipt as verified; inspect transaction {receipt.txHash} on Horizon.
          </Alert>
        )
      ) : null}
    </div>
  );
}

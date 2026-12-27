"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { ExternalLink, History, Loader2, RefreshCw } from "lucide-react";
import { Alert, Badge, Button, type BadgeVariant } from "@/components/ui";
import type { StoredRecoveryAttempt } from "@/core";
import type { AttemptStatus } from "@/domain";
import { formatApiError } from "@/lib/api-error";
import { isSafeTxHash, truncateMiddle } from "@/lib/utils";

const STATUS_FILTERS: readonly (AttemptStatus | "ALL")[] = [
  "ALL",
  "QUOTED",
  "DRAFTED",
  "PROVIDER_SIGNED",
  "SUBMITTED",
  "UNKNOWN",
  "CONFIRMED",
  "FAILED",
  "CANCELLED",
];

function getStatusVariant(status: AttemptStatus): BadgeVariant {
  if (status === "CONFIRMED") return "eligible";
  if (status === "UNKNOWN" || status === "SUBMITTED") return "testnet";
  if (
    status === "FAILED" ||
    status === "REJECTED" ||
    status === "EXPIRED" ||
    status === "CANCELLED"
  ) {
    return "blocked";
  }
  return "ordinary";
}

interface AttemptsPayload {
  persistenceMode?: string;
  attempts?: readonly StoredRecoveryAttempt[];
  error?: { code?: string; message?: string };
}

export function HistoryView() {
  const [filter, setFilter] = useState<AttemptStatus | "ALL">("ALL");
  const [attempts, setAttempts] = useState<readonly StoredRecoveryAttempt[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadAttempts = useCallback(async (statusFilter: AttemptStatus | "ALL") => {
    setLoading(true);
    setError(null);
    try {
      const qs = statusFilter === "ALL" ? "" : `?status=${encodeURIComponent(statusFilter)}`;
      const res = await fetch(`/api/v1/attempts${qs}`, { cache: "no-store" });
      const data = (await res.json()) as AttemptsPayload;
      if (!res.ok) {
        const formatted = formatApiError(
          res.status,
          data,
          res.headers.get("Retry-After"),
          "Failed to load recovery attempts.",
        );
        setError(formatted.message);
        return;
      }
      setAttempts(data.attempts ?? []);
    } catch {
      setError("Could not reach the CLAIMLIFT attempts API.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    let active = true;
    const qs = filter === "ALL" ? "" : `?status=${encodeURIComponent(filter)}`;
    fetch(`/api/v1/attempts${qs}`, { cache: "no-store" })
      .then(async (res) => {
        const data = (await res.json()) as AttemptsPayload;
        if (!active) return;
        if (!res.ok) {
          const formatted = formatApiError(
            res.status,
            data,
            res.headers.get("Retry-After"),
            "Failed to load recovery attempts.",
          );
          setError(formatted.message);
          return;
        }
        setError(null);
        setAttempts(data.attempts ?? []);
      })
      .catch(() => {
        if (!active) return;
        setError("Could not reach the CLAIMLIFT attempts API.");
      })
      .finally(() => {
        if (!active) return;
        setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [filter]);

  return (
    <div className="space-y-8">
      <Alert variant="info" title="Authenticated Session Scope">
        Attempt history is scoped to your authenticated Stellar Testnet wallet session. Connect and
        sign in with your wallet to view your recovery attempts.
      </Alert>

      {/* Filter Bar */}
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-white/[0.07] pb-5">
        <div className="flex flex-wrap gap-1.5" role="group" aria-label="Filter by attempt status">
          {STATUS_FILTERS.map((status) => (
            <button
              key={status}
              type="button"
              onClick={() => setFilter(status)}
              className={
                filter === status
                  ? "cursor-pointer rounded-full bg-[#f3ece0] px-3.5 py-1.5 font-mono text-[10.5px] font-medium text-[#0b0a0e]"
                  : "cursor-pointer rounded-full border border-white/[0.09] bg-transparent px-3.5 py-1.5 font-mono text-[10.5px] font-medium text-ink-muted transition-colors hover:border-white/25 hover:text-white"
              }
            >
              {status}
            </button>
          ))}
        </div>

        <Button variant="secondary" size="sm" onClick={() => void loadAttempts(filter)}>
          <RefreshCw
            className={loading ? "h-3.5 w-3.5 animate-spin" : "h-3.5 w-3.5"}
            aria-hidden="true"
          />
          Refresh
        </Button>
      </div>

      {error ? (
        <Alert variant="danger" title="History unavailable">
          {error}
        </Alert>
      ) : null}

      {loading ? (
        <div className="flex items-center justify-center gap-2.5 py-20 text-sm font-light text-ink-muted">
          <Loader2 className="h-4 w-4 animate-spin text-[#9b6df6]" aria-hidden="true" />
          Loading recovery attempts...
        </div>
      ) : error ? null : attempts.length === 0 ? (
        <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-white/[0.1] bg-white/[0.01] px-6 py-20 text-center">
          <div className="flex h-11 w-11 items-center justify-center rounded-full border border-white/[0.1] text-[#9b6df6]">
            <History className="h-5 w-5" aria-hidden="true" />
          </div>
          <h3 className="font-editorial mt-5 text-2xl text-[#f2f0f7]">
            No recovery attempts recorded
          </h3>
          <p className="mt-2 max-w-md text-[13.5px] leading-6 font-light text-ink-muted">
            {filter === "ALL"
              ? "Start by inspecting a Stellar Testnet account and requesting a quote once a live provider is connected."
              : `No attempts currently match status "${filter}".`}
          </p>
          <div className="mt-6 flex flex-wrap justify-center gap-3">
            <Link
              href="/inspect"
              className="inline-flex h-10 items-center rounded-full bg-[#f3ece0] px-5 text-xs font-medium text-[#0b0a0e] transition-colors hover:bg-white"
            >
              Inspect Account
            </Link>
            <Link
              href="/receipts"
              className="inline-flex h-10 items-center rounded-full border border-white/[0.14] px-5 text-xs font-medium text-ink transition-colors hover:border-white/30 hover:bg-white/[0.05]"
            >
              Verify a TX Hash
            </Link>
          </div>
        </div>
      ) : (
        <div className="divide-y divide-white/[0.07] border-y border-white/[0.07]">
          {attempts.map((attempt) => (
            <div
              key={attempt.attemptId}
              className="flex flex-col gap-3 py-5 sm:flex-row sm:items-center sm:justify-between"
            >
              <div className="min-w-0 space-y-1.5">
                <div className="flex flex-wrap items-center gap-2.5">
                  <span className="font-mono text-sm font-medium text-white">
                    {attempt.attemptId}
                  </span>
                  <Badge
                    variant={getStatusVariant(attempt.status)}
                    className="font-mono text-[10px]"
                  >
                    {attempt.status}
                  </Badge>
                </div>
                <p className="font-mono text-[11.5px] text-ink-muted">
                  {attempt.asset.code} · Recipient{" "}
                  {truncateMiddle(attempt.recipientPublicKey, 6, 6)} · Balance{" "}
                  {truncateMiddle(attempt.balanceId, 8, 8)}
                </p>
                {attempt.expectedTxHash ? (
                  <p className="font-mono text-[11px] text-ink-secondary">
                    TX Hash: {truncateMiddle(attempt.expectedTxHash, 10, 10)}
                  </p>
                ) : null}
              </div>

              <div className="flex shrink-0 items-center gap-4">
                <span className="font-mono text-[11px] text-ink-muted">{attempt.updatedAt}</span>
                {isSafeTxHash(attempt.expectedTxHash) ? (
                  <Link
                    href={`/receipts/${attempt.expectedTxHash}`}
                    className="inline-flex h-9 items-center gap-1.5 rounded-full border border-white/[0.14] px-4 text-xs font-medium text-ink transition-colors hover:border-white/30 hover:bg-white/[0.05]"
                  >
                    Verify Receipt
                    <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                  </Link>
                ) : null}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

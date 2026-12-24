"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { ExternalLink, History, Loader2, RefreshCw } from "lucide-react";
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
import type { StoredRecoveryAttempt } from "@/core";
import type { AttemptStatus } from "@/domain";
import { truncateMiddle } from "@/lib/utils";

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
  error?: { message?: string };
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
        setError(data.error?.message ?? "Failed to load recovery attempts.");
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
          setError(data.error?.message ?? "Failed to load recovery attempts.");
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
    <div className="space-y-6">
      <Alert variant="warning" title="Ephemeral Dev Persistence Active">
        Attempt history reads from the real orchestration runtime (no fake rows). Until Member 2
        connects PostgreSQL persistence, attempts live only for the current server process.
      </Alert>

      {/* Filter Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap gap-1.5" role="group" aria-label="Filter by attempt status">
          {STATUS_FILTERS.map((status) => (
            <button
              key={status}
              type="button"
              onClick={() => setFilter(status)}
              className={
                filter === status
                  ? "claimlift-btn-gradient cursor-pointer rounded-full border border-purple-300/40 px-3 py-1 font-mono text-[11px] font-medium text-white"
                  : "cursor-pointer rounded-full border border-border bg-[#120b24]/80 px-3 py-1 font-mono text-[11px] font-medium text-ink-secondary transition-colors hover:border-purple-400/35 hover:text-white"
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
        <Card>
          <CardContent className="flex items-center justify-center gap-2 py-12 text-sm text-ink-muted">
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
            Loading recovery attempts...
          </CardContent>
        </Card>
      ) : attempts.length === 0 ? (
        <Card>
          <CardContent className="flex flex-col items-center justify-center py-12 text-center">
            <div className="flex h-12 w-12 items-center justify-center rounded-xl border border-purple-400/25 bg-purple-500/12 text-purple-300">
              <History className="h-5 w-5" aria-hidden="true" />
            </div>
            <h3 className="mt-4 text-sm font-semibold text-white">No recovery attempts recorded</h3>
            <p className="mt-1 max-w-md text-xs leading-5 text-ink-secondary">
              {filter === "ALL"
                ? "Start by inspecting a Stellar Testnet account and requesting a quote once a live provider is connected."
                : `No attempts currently match status "${filter}".`}
            </p>
            <div className="mt-4 flex gap-2">
              <Link
                href="/inspect"
                className="claimlift-btn-gradient inline-flex h-9 items-center rounded-lg border border-purple-300/30 px-3.5 text-xs font-medium text-white"
              >
                Inspect Account
              </Link>
              <Link
                href="/receipts"
                className="inline-flex h-9 items-center rounded-lg border border-border-strong bg-[#17102a]/85 px-3.5 text-xs font-medium text-ink transition-colors hover:border-purple-400/40 hover:bg-[#21173b]"
              >
                Verify a TX Hash
              </Link>
            </div>
          </CardContent>
        </Card>
      ) : (
        <div className="space-y-3">
          {attempts.map((attempt) => (
            <Card key={attempt.attemptId}>
              <CardHeader className="pb-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <CardTitle className="font-mono text-sm">{attempt.attemptId}</CardTitle>
                    <Badge variant={getStatusVariant(attempt.status)} className="font-mono">
                      {attempt.status}
                    </Badge>
                  </div>
                  <span className="font-mono text-[11px] text-ink-muted">{attempt.updatedAt}</span>
                </div>
                <CardDescription className="font-mono text-xs">
                  Asset: {attempt.asset.code} · Recipient:{" "}
                  {truncateMiddle(attempt.recipientPublicKey, 6, 6)}
                </CardDescription>
              </CardHeader>
              <CardContent className="flex flex-wrap items-center justify-between gap-3 text-xs">
                <div className="space-y-1">
                  <p className="font-mono text-ink-secondary">
                    Balance: {truncateMiddle(attempt.balanceId, 8, 8)}
                  </p>
                  {attempt.expectedTxHash ? (
                    <p className="font-mono text-ink-muted">
                      TX Hash: {truncateMiddle(attempt.expectedTxHash, 10, 10)}
                    </p>
                  ) : null}
                </div>

                {attempt.expectedTxHash ? (
                  <Link
                    href={`/receipts/${attempt.expectedTxHash}`}
                    className="inline-flex h-8 items-center gap-1.5 rounded-md border border-border-strong bg-surface px-3 text-xs font-medium text-ink hover:bg-surface-muted"
                  >
                    Verify Receipt
                    <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                  </Link>
                ) : null}
              </CardContent>
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}

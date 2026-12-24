import Link from "next/link";
import {
  ArrowRight,
  CheckCircle2,
  Clock,
  FileCheck2,
  LockKeyhole,
  ShieldCheck,
  XCircle,
} from "lucide-react";
import {
  Alert,
  Badge,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui";
import { getRecoveryOrchestrator } from "@/core";
import { truncateMiddle } from "@/lib/utils";

export const dynamic = "force-dynamic";

const DISPOSITIONS = [
  {
    name: "ELIGIBLE",
    variant: "eligible",
    detail: "Valid recovery method addresses the blocker.",
  },
  {
    name: "ORDINARY",
    variant: "ordinary",
    detail: "Claimable directly — no paid provider needed.",
  },
  {
    name: "BLOCKED",
    variant: "blocked",
    detail: "Issuer restriction, expiry, or claimed state prevents recovery.",
  },
  {
    name: "UNSUPPORTED",
    variant: "neutral",
    detail: "Asset, account, or operation falls outside MVP policy.",
  },
  {
    name: "UNAVAILABLE",
    variant: "testnet",
    detail: "Required ledger or provider service cannot be trusted.",
  },
] as const;

export default async function HomePage() {
  const summary = await getRecoveryOrchestrator().getSummary();

  const stats = [
    {
      label: "Confirmed Recoveries",
      value: summary.confirmedRecoveries,
      icon: CheckCircle2,
      tone: "text-status-eligible",
    },
    {
      label: "Pending Attempts",
      value: summary.pendingAttempts,
      icon: Clock,
      tone: "text-status-testnet",
    },
    {
      label: "Failed / Expired",
      value: summary.failedOrExpiredAttempts,
      icon: XCircle,
      tone: "text-status-blocked",
    },
    {
      label: "Verified Receipts",
      value: summary.verifiedReceipts,
      icon: FileCheck2,
      tone: "text-brand",
    },
  ] as const;

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <div className="mb-2 flex items-center gap-2">
            <Badge variant="brand">MVP Complete (M1–M6)</Badge>
            <Badge variant="testnet">Testnet Only</Badge>
          </div>
          <h1 className="text-2xl font-bold tracking-tight text-ink sm:text-3xl">
            Payment Recovery Infrastructure
          </h1>
          <p className="mt-1 max-w-2xl text-sm text-ink-secondary">
            CLAIMLIFT diagnoses blocked Stellar claimable balances, applies deterministic recovery
            policy, coordinates dual-signed Testnet settlement, and independently verifies receipts.
          </p>
        </div>

        <Link
          href="/inspect"
          className="inline-flex h-9 shrink-0 items-center justify-center gap-2 rounded-lg bg-brand px-4 text-sm font-medium text-white shadow-xs transition-colors hover:bg-brand-hover"
        >
          Inspect Account
          <ArrowRight className="h-4 w-4" aria-hidden="true" />
        </Link>
      </div>

      <Alert variant="warning" title="Live Runtime Statistics (Ephemeral Dev Store)">
        Counts below reflect the real orchestration store (zero fabricated stats). Persistence is
        currently <span className="font-mono font-semibold">{summary.persistenceMode}</span> until
        Member 2 integrates PostgreSQL and live provider inventory.
      </Alert>

      {/* Live Summary Metrics */}
      <section
        aria-label="Recovery statistics"
        className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4"
      >
        {stats.map((stat) => {
          const Icon = stat.icon;
          return (
            <Card key={stat.label}>
              <CardContent className="p-5">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-medium text-ink-muted">{stat.label}</span>
                  <Icon className={`h-4 w-4 ${stat.tone}`} aria-hidden="true" />
                </div>
                <p className="mt-2 font-mono text-2xl font-bold text-ink tabular-nums">
                  {stat.value}
                </p>
              </CardContent>
            </Card>
          );
        })}
      </section>

      {/* Recent Attempts + Dispositions */}
      <div className="grid gap-6 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader className="flex flex-row items-center justify-between gap-2">
            <div>
              <CardTitle>Recent Recovery Attempts</CardTitle>
              <CardDescription>Live state-machine records from the current runtime</CardDescription>
            </div>
            <Link href="/history" className="text-xs font-medium text-brand hover:underline">
              View all
            </Link>
          </CardHeader>
          <CardContent>
            {summary.recentAttempts.length === 0 ? (
              <div className="rounded-lg border border-dashed border-border bg-canvas px-4 py-8 text-center text-xs text-ink-secondary">
                No recovery attempts recorded yet. Inspect a Testnet account or verify an existing
                transaction hash on{" "}
                <Link href="/receipts" className="font-medium text-brand hover:underline">
                  /receipts
                </Link>
                .
              </div>
            ) : (
              <div className="space-y-2">
                {summary.recentAttempts.map((attempt) => (
                  <div
                    key={attempt.attemptId}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-canvas px-3 py-2 text-xs"
                  >
                    <div className="flex items-center gap-2">
                      <span className="font-mono font-medium text-ink">
                        {truncateMiddle(attempt.attemptId, 8, 6)}
                      </span>
                      <Badge variant="neutral" className="font-mono text-[10px]">
                        {attempt.status}
                      </Badge>
                    </div>
                    <span className="font-mono text-[11px] text-ink-muted">
                      {attempt.asset.code}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Safety Guarantees</CardTitle>
            <CardDescription>Non-negotiable MVP guardrails</CardDescription>
          </CardHeader>
          <CardContent className="space-y-3 text-xs text-ink-secondary">
            <div className="flex gap-2.5">
              <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-brand" aria-hidden="true" />
              <p>
                <span className="font-semibold text-ink">Fail-closed policy:</span> uncertain ledger
                state or stale quotes block signing.
              </p>
            </div>
            <div className="flex gap-2.5">
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-brand" aria-hidden="true" />
              <p>
                <span className="font-semibold text-ink">Transparent fees:</span> outright XLM
                transfer is never mislabeled as native reserve sponsorship.
              </p>
            </div>
            <div className="flex gap-2.5">
              <LockKeyhole className="mt-0.5 h-4 w-4 shrink-0 text-brand" aria-hidden="true" />
              <p>
                <span className="font-semibold text-ink">No blind signing:</span> independent
                transaction decoding and hash-first reconciliation.
              </p>
            </div>
            <div className="mt-4 border-t border-border pt-3">
              <div className="flex flex-wrap gap-1.5">
                {DISPOSITIONS.map((item) => (
                  <Badge key={item.name} variant={item.variant} className="font-mono text-[10px]">
                    {item.name}
                  </Badge>
                ))}
              </div>
            </div>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}

import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { EditorialHero } from "@/components/features/home/editorial-hero";
import { Badge, type BadgeVariant } from "@/components/ui";
import { getRecoveryOrchestrator } from "@/core";
import type { AttemptStatus } from "@/domain";
import { getLiveSystemStatus, type ServiceHealthState } from "@/lib/system-status";
import { isSafeTxHash, truncateMiddle } from "@/lib/utils";

export const dynamic = "force-dynamic";

function getAttemptBadgeVariant(status: AttemptStatus): BadgeVariant {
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

function getHealthDot(state: ServiceHealthState): string {
  switch (state) {
    case "ONLINE":
    case "READY":
      return "bg-emerald-400";
    case "UNAVAILABLE":
      return "bg-rose-400";
    case "UNKNOWN":
      return "bg-amber-400";
    case "NOT_CONFIGURED":
      return "bg-white/25";
  }
}

async function loadSafeSummary() {
  try {
    const data = await getRecoveryOrchestrator().getSummary();
    return { ...data, persistenceUnavailable: false as const };
  } catch {
    return {
      totalAttempts: 0,
      confirmedRecoveries: 0,
      pendingAttempts: 0,
      failedOrExpiredAttempts: 0,
      verifiedReceipts: 0,
      recentAttempts: [],
      persistenceUnavailable: true as const,
    };
  }
}

export default async function HomePage() {
  const [summary, systemServices] = await Promise.all([loadSafeSummary(), getLiveSystemStatus()]);

  return (
    <div>
      {/* Full-Viewport Editorial Hero + Metrics Strip */}
      <EditorialHero
        metrics={{
          recovered: summary.confirmedRecoveries,
          pending: summary.pendingAttempts,
          verified: summary.verifiedReceipts,
        }}
      />

      {/* Understated Below-the-Fold Live Runtime Section */}
      <section
        id="runtime-overview"
        className="mx-auto max-w-[1440px] scroll-mt-20 px-5 py-16 sm:px-8 sm:py-20 lg:px-12"
      >
        <div className="grid gap-14 lg:grid-cols-12">
          {/* Left: Recent Attempts */}
          <div className="lg:col-span-7">
            <div className="flex items-end justify-between gap-4 border-b border-white/[0.08] pb-5">
              <div>
                <p className="text-[10px] font-medium tracking-[0.22em] text-ink-muted uppercase">
                  Runtime Ledger
                </p>
                <h2 className="font-editorial mt-2 text-3xl text-white sm:text-4xl">
                  Recent Recovery Attempts
                </h2>
              </div>
              <Link
                href="/history"
                className="inline-flex shrink-0 items-center gap-1.5 text-xs font-medium text-ink-secondary transition-colors hover:text-white"
              >
                <span>View History</span>
                <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
              </Link>
            </div>

            <div className="mt-6">
              {summary.recentAttempts.length === 0 ? (
                <div className="py-12">
                  <p className="text-sm text-ink-secondary">
                    {summary.persistenceUnavailable
                      ? "Database unavailable — configure DATABASE_URL in .env.local to load live records."
                      : "No recovery attempts recorded yet."}
                  </p>
                  <p className="mt-1.5 text-xs text-ink-muted">
                    Inspect a Stellar Testnet account to diagnose pending claimable balances and
                    start a deterministic recovery flow.
                  </p>
                  <Link
                    href="/inspect"
                    className="mt-5 inline-flex items-center gap-2 text-xs font-medium text-brand transition-colors hover:text-purple-300"
                  >
                    <span>Inspect an Account</span>
                    <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                  </Link>
                </div>
              ) : (
                <div className="divide-y divide-white/[0.07]">
                  {summary.recentAttempts.map((attempt) => (
                    <div
                      key={attempt.attemptId}
                      className="flex flex-wrap items-center justify-between gap-3 py-4 text-xs"
                    >
                      <div className="flex items-center gap-3">
                        <span className="font-mono text-white">
                          {truncateMiddle(attempt.attemptId, 8, 6)}
                        </span>
                        <Badge
                          variant={getAttemptBadgeVariant(attempt.status)}
                          className="font-mono text-[10px]"
                        >
                          {attempt.status}
                        </Badge>
                      </div>
                      <div className="flex items-center gap-4">
                        <span className="font-mono text-ink-muted">{attempt.asset.code}</span>
                        {isSafeTxHash(attempt.expectedTxHash) ? (
                          <Link
                            href={`/receipts/${attempt.expectedTxHash}`}
                            className="text-brand hover:text-purple-300"
                          >
                            Verify Receipt
                          </Link>
                        ) : null}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>

          {/* Right: Live System Status */}
          <div className="lg:col-span-5">
            <div className="flex items-end justify-between gap-4 border-b border-white/[0.08] pb-5">
              <div>
                <p className="text-[10px] font-medium tracking-[0.22em] text-ink-muted uppercase">
                  Live Diagnostics
                </p>
                <h2 className="font-editorial mt-2 text-3xl text-white sm:text-4xl">
                  System Status
                </h2>
              </div>
              <Link
                href="/developers"
                className="inline-flex shrink-0 items-center gap-1.5 text-xs font-medium text-ink-secondary transition-colors hover:text-white"
              >
                <span>API Spec</span>
                <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
              </Link>
            </div>

            <div className="mt-2 divide-y divide-white/[0.07]">
              {systemServices.map((service) => (
                <div
                  key={service.id}
                  title={service.detail}
                  className="flex items-center justify-between gap-4 py-4"
                >
                  <div className="flex min-w-0 items-center gap-3">
                    <span
                      className={`h-1.5 w-1.5 shrink-0 rounded-full ${getHealthDot(service.state)}`}
                      aria-hidden="true"
                    />
                    <span className="truncate text-sm text-ink-secondary">{service.label}</span>
                  </div>
                  <span className="shrink-0 font-mono text-[11px] text-ink-muted">
                    {service.badgeLabel}
                  </span>
                </div>
              ))}
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}

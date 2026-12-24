import Link from "next/link";
import {
  Activity,
  ArrowRight,
  CheckCircle2,
  Clock,
  FileCheck2,
  FileSearch,
  GitBranch,
  Layers,
  XCircle,
} from "lucide-react";
import { Badge, type BadgeVariant } from "@/components/ui";
import { getRecoveryOrchestrator } from "@/core";
import type { AttemptStatus } from "@/domain";
import { getLiveSystemStatus, type ServiceHealthState } from "@/lib/system-status";
import { truncateMiddle } from "@/lib/utils";

export const dynamic = "force-dynamic";

const RECOVERY_STAGES = [
  {
    step: "01",
    title: "Inspect",
    subtitle: "Analyze claims & eligibility",
    href: "/inspect",
    highlighted: true,
  },
  {
    step: "02",
    title: "Quote",
    subtitle: "Get recovery terms",
    href: "/recover",
    highlighted: false,
  },
  {
    step: "03",
    title: "Sign",
    subtitle: "Dual signing",
    href: "/recover",
    highlighted: false,
  },
  {
    step: "04",
    title: "Settle",
    subtitle: "On-chain & verify",
    href: "/receipts",
    highlighted: false,
  },
] as const;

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

function getHealthStyles(state: ServiceHealthState): { dot: string; badge: BadgeVariant } {
  switch (state) {
    case "ONLINE":
    case "READY":
      return {
        dot: "bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.75)]",
        badge: "eligible",
      };
    case "UNAVAILABLE":
      return {
        dot: "bg-rose-400 shadow-[0_0_8px_rgba(251,113,133,0.65)]",
        badge: "blocked",
      };
    case "UNKNOWN":
      return {
        dot: "bg-amber-400 shadow-[0_0_8px_rgba(251,191,36,0.6)]",
        badge: "testnet",
      };
    case "NOT_CONFIGURED":
      return {
        dot: "bg-[#6c628a]",
        badge: "neutral",
      };
  }
}

export default async function HomePage() {
  const [summary, systemServices] = await Promise.all([
    getRecoveryOrchestrator().getSummary(),
    getLiveSystemStatus(),
  ]);

  const kpis = [
    {
      label: "Confirmed Recoveries",
      value: summary.confirmedRecoveries,
      icon: CheckCircle2,
      iconWrap: "border-emerald-400/25 bg-emerald-500/12 text-emerald-300",
      glow: "from-emerald-500/10 to-transparent",
    },
    {
      label: "Pending Attempts",
      value: summary.pendingAttempts,
      icon: Clock,
      iconWrap: "border-purple-400/30 bg-purple-500/15 text-purple-300",
      glow: "from-purple-500/14 to-transparent",
    },
    {
      label: "Failed / Expired",
      value: summary.failedOrExpiredAttempts,
      icon: XCircle,
      iconWrap: "border-rose-400/25 bg-rose-500/12 text-rose-300",
      glow: "from-rose-500/10 to-transparent",
    },
    {
      label: "Verified Receipts",
      value: summary.verifiedReceipts,
      icon: FileCheck2,
      iconWrap: "border-sky-400/25 bg-sky-500/12 text-sky-300",
      glow: "from-sky-500/10 to-transparent",
    },
  ] as const;

  return (
    <div className="animate-fade-up space-y-6">
      {/* Hero Section */}
      <section className="relative overflow-hidden rounded-3xl border border-purple-400/15 bg-gradient-to-br from-[#120b24]/90 via-[#0d081a]/92 to-[#090513]/95 px-6 py-8 sm:px-8 sm:py-10 lg:px-10 lg:py-12">
        {/* Flowing abstract purple ribbon + subtle Stellar-inspired emblem */}
        <svg
          viewBox="0 0 900 360"
          fill="none"
          preserveAspectRatio="xMidYMid slice"
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 h-full w-full"
        >
          <defs>
            <radialGradient id="hero-right-glow" cx="76%" cy="56%" r="42%">
              <stop offset="0%" stopColor="#a855f7" stopOpacity="0.34" />
              <stop offset="50%" stopColor="#6d28d9" stopOpacity="0.14" />
              <stop offset="100%" stopColor="#090513" stopOpacity="0" />
            </radialGradient>
            <linearGradient id="hero-ribbon-1" x1="360" y1="360" x2="920" y2="110">
              <stop offset="0%" stopColor="#7c3aed" stopOpacity="0" />
              <stop offset="38%" stopColor="#c084fc" stopOpacity="0.72" />
              <stop offset="68%" stopColor="#a855f7" stopOpacity="0.45" />
              <stop offset="100%" stopColor="#6d28d9" stopOpacity="0" />
            </linearGradient>
            <linearGradient id="hero-ribbon-2" x1="420" y1="340" x2="940" y2="160">
              <stop offset="0%" stopColor="#9333ea" stopOpacity="0" />
              <stop offset="45%" stopColor="#e879f9" stopOpacity="0.38" />
              <stop offset="100%" stopColor="#7c3aed" stopOpacity="0" />
            </linearGradient>
          </defs>

          <rect width="900" height="360" fill="url(#hero-right-glow)" />

          {/* Flowing light curves */}
          <path
            d="M360 360 C 490 315, 560 220, 680 198 C 770 182, 845 140, 920 96"
            stroke="url(#hero-ribbon-1)"
            strokeWidth="3.5"
          />
          <path
            d="M390 365 C 520 320, 580 236, 705 212 C 790 195, 860 156, 930 112"
            stroke="url(#hero-ribbon-2)"
            strokeWidth="1.5"
          />
          <path
            d="M460 355 C 565 290, 650 238, 760 222 C 825 212, 875 186, 925 162"
            stroke="url(#hero-ribbon-2)"
            strokeWidth="1"
            strokeOpacity="0.5"
          />

          {/* Restrained geometric Stellar-inspired ring + slashes */}
          <g transform="translate(690, 175)" opacity="0.22">
            <circle
              cx="0"
              cy="0"
              r="76"
              stroke="#c4b5fd"
              strokeWidth="14"
              strokeDasharray="195 45"
              transform="rotate(-24)"
            />
            <line x1="-102" y1="30" x2="100" y2="-66" stroke="#c4b5fd" strokeWidth="14" />
            <line x1="-100" y1="68" x2="102" y2="-28" stroke="#a78bfa" strokeWidth="14" />
          </g>
        </svg>

        <div className="relative z-10 max-w-2xl">
          <p className="text-[11px] font-semibold tracking-[0.22em] text-purple-300/85 uppercase">
            Autonomous Recovery Infrastructure
          </p>

          <h1 className="mt-4 text-3xl leading-[1.12] font-bold tracking-tight text-white sm:text-5xl">
            Recover Blocked
            <br />
            <span className="claimlift-text-gradient">Stellar</span> Claimable Balances
          </h1>

          <p className="mt-4 max-w-xl text-sm leading-6 text-ink-secondary sm:text-[15px]">
            Diagnose blocked claimable balances, discover eligible recovery paths, coordinate secure
            dual-signature settlements, and independently verify every recovery.
          </p>

          <div className="mt-7 flex flex-wrap items-center gap-3.5">
            <Link
              href="/inspect"
              className="claimlift-btn-gradient inline-flex h-11 items-center gap-2 rounded-xl border border-purple-300/30 px-5 text-sm font-semibold text-white transition-all duration-200 hover:-translate-y-0.5"
            >
              <span>Inspect an Account</span>
              <ArrowRight className="h-4 w-4" aria-hidden="true" />
            </Link>

            <Link
              href="/recover"
              className="inline-flex h-11 items-center gap-2 rounded-xl border border-purple-400/30 bg-[#171029]/80 px-5 text-sm font-medium text-ink transition-all duration-200 hover:border-purple-400/55 hover:bg-[#22173c] hover:text-white"
            >
              <Layers className="h-4 w-4 text-purple-300" aria-hidden="true" />
              <span>Explore Recovery Flow</span>
            </Link>
          </div>
        </div>
      </section>

      {/* Four Live Statistics Cards */}
      <section
        aria-label="Recovery statistics"
        className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4"
      >
        {kpis.map((kpi) => {
          const Icon = kpi.icon;
          return (
            <div
              key={kpi.label}
              className="claimlift-glass group relative overflow-hidden rounded-2xl border border-border p-5 transition-all duration-200 hover:border-border-strong"
            >
              <div
                aria-hidden="true"
                className={`pointer-events-none absolute inset-x-0 top-0 h-16 bg-gradient-to-b ${kpi.glow} opacity-70`}
              />
              <div className="relative flex items-center gap-3">
                <div
                  className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border ${kpi.iconWrap}`}
                >
                  <Icon className="h-4.5 w-4.5" aria-hidden="true" />
                </div>
                <span className="text-sm font-medium text-ink-secondary">{kpi.label}</span>
              </div>
              <p className="relative mt-4 font-mono text-3xl font-bold tracking-tight text-white tabular-nums">
                {kpi.value}
              </p>
            </div>
          );
        })}
      </section>

      {/* Main Two-Column Content */}
      <div className="grid gap-6 lg:grid-cols-12">
        {/* Left: Recent Recovery Attempts */}
        <section className="claimlift-glass flex flex-col rounded-2xl border border-border p-6 lg:col-span-7">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="flex items-start gap-3">
              <div className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-purple-400/30 bg-purple-500/15 text-purple-300">
                <Layers className="h-4.5 w-4.5" aria-hidden="true" />
              </div>
              <div>
                <h2 className="text-base font-semibold tracking-tight text-white">
                  Recent Recovery Attempts
                </h2>
                <p className="mt-0.5 text-xs text-ink-muted">
                  Live state-machine records from the current runtime
                </p>
              </div>
            </div>

            <Link
              href="/history"
              className="inline-flex items-center gap-1.5 text-xs font-medium text-purple-300 transition-colors hover:text-purple-200"
            >
              <span>View History</span>
              <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
            </Link>
          </div>

          <div className="mt-5 flex flex-1 flex-col">
            {summary.recentAttempts.length === 0 ? (
              <div className="flex flex-1 flex-col items-center justify-center rounded-2xl border border-border bg-[#0b0717]/65 px-6 py-12 text-center">
                <div className="flex h-12 w-12 items-center justify-center rounded-xl border border-purple-400/25 bg-purple-500/12 text-purple-300">
                  <FileSearch className="h-6 w-6" aria-hidden="true" />
                </div>
                <h3 className="mt-5 text-base font-semibold text-white">
                  No recovery attempts yet
                </h3>
                <p className="mt-2 max-w-sm text-xs leading-5 text-ink-muted">
                  Inspect a Stellar Testnet account to discover claimable balances and begin a
                  recovery.
                </p>
                <Link
                  href="/inspect"
                  className="claimlift-btn-gradient mt-6 inline-flex h-10 items-center gap-2 rounded-xl border border-purple-300/30 px-5 text-xs font-semibold text-white transition-all duration-200 hover:-translate-y-0.5"
                >
                  <span>Inspect an Account</span>
                  <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                </Link>
              </div>
            ) : (
              <div className="space-y-2.5">
                {summary.recentAttempts.map((attempt) => (
                  <div
                    key={attempt.attemptId}
                    className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-[#0b0717]/65 px-4 py-3 text-xs transition-colors hover:border-border-strong"
                  >
                    <div className="flex min-w-0 items-center gap-2.5">
                      <span className="truncate font-mono font-medium text-white">
                        {truncateMiddle(attempt.attemptId, 8, 6)}
                      </span>
                      <Badge
                        variant={getAttemptBadgeVariant(attempt.status)}
                        className="font-mono text-[10px]"
                      >
                        {attempt.status}
                      </Badge>
                    </div>
                    <div className="flex items-center gap-3">
                      <span className="font-mono text-[11px] text-ink-muted">
                        {attempt.asset.code}
                      </span>
                      {attempt.expectedTxHash ? (
                        <Link
                          href={`/receipts/${attempt.expectedTxHash}`}
                          className="font-medium text-purple-300 hover:text-purple-200"
                        >
                          Receipt
                        </Link>
                      ) : null}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </section>

        {/* Right: Recovery Flow + System Status */}
        <div className="flex flex-col gap-6 lg:col-span-5">
          {/* Recovery Flow */}
          <section className="claimlift-glass rounded-2xl border border-border p-6">
            <div className="flex items-center gap-2.5">
              <GitBranch className="h-4.5 w-4.5 text-purple-300" aria-hidden="true" />
              <h2 className="text-base font-semibold tracking-tight text-white">Recovery Flow</h2>
            </div>

            <div className="relative mt-6 grid grid-cols-2 gap-4 sm:grid-cols-4 sm:gap-2">
              {/* Connecting purple horizontal line */}
              <div
                aria-hidden="true"
                className="pointer-events-none absolute top-5 right-[12%] left-[12%] hidden h-[2px] bg-gradient-to-r from-purple-400 via-purple-500/50 to-purple-400/20 sm:block"
              />

              {RECOVERY_STAGES.map((stage) => (
                <Link
                  key={stage.step}
                  href={stage.href}
                  className="group relative flex flex-col items-center text-center transition-transform duration-200 hover:-translate-y-0.5"
                >
                  <div
                    className={
                      stage.highlighted
                        ? "claimlift-btn-gradient relative z-10 flex h-10 w-10 items-center justify-center rounded-full border border-purple-300/60 font-mono text-xs font-bold text-white"
                        : "relative z-10 flex h-10 w-10 items-center justify-center rounded-full border border-purple-400/35 bg-[#150e28] font-mono text-xs font-semibold text-purple-200 transition-colors group-hover:border-purple-300/60 group-hover:bg-[#221640] group-hover:text-white"
                    }
                  >
                    {stage.step}
                  </div>
                  <span className="mt-3 text-xs font-semibold text-white">{stage.title}</span>
                  <span className="mt-1 text-[11px] leading-4 text-ink-muted">
                    {stage.subtitle}
                  </span>
                </Link>
              ))}
            </div>
          </section>

          {/* System Status */}
          <section className="claimlift-glass flex-1 rounded-2xl border border-border p-6">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2.5">
                <Activity className="h-4.5 w-4.5 text-purple-300" aria-hidden="true" />
                <h2 className="text-base font-semibold tracking-tight text-white">System Status</h2>
              </div>
              <Link
                href="/developers"
                className="inline-flex items-center gap-1 text-xs font-medium text-purple-300 transition-colors hover:text-purple-200"
              >
                <span>View Details</span>
                <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
              </Link>
            </div>

            <div className="mt-5 divide-y divide-border">
              {systemServices.map((service) => {
                const style = getHealthStyles(service.state);
                return (
                  <div
                    key={service.id}
                    title={service.detail}
                    className="flex items-center justify-between gap-3 py-3 first:pt-0 last:pb-0"
                  >
                    <div className="flex min-w-0 items-center gap-2.5">
                      <span
                        className={`h-2 w-2 shrink-0 rounded-full ${style.dot}`}
                        aria-hidden="true"
                      />
                      <span className="truncate text-sm text-ink-secondary">{service.label}</span>
                    </div>
                    <Badge variant={style.badge} className="shrink-0 text-[11px]">
                      {service.badgeLabel}
                    </Badge>
                  </div>
                );
              })}
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}

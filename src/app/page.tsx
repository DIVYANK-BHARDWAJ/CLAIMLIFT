import Link from "next/link";
import {
  ArrowRight,
  CheckCircle2,
  Cpu,
  FileCheck2,
  LockKeyhole,
  SearchCode,
  ShieldCheck,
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

const PILLARS = [
  {
    title: "Diagnose",
    description: "Read current Stellar Testnet account, claim, asset, and issuer state.",
    icon: SearchCode,
    milestone: "M3",
  },
  {
    title: "Decide",
    description: "Deterministic rules classify eligibility without AI deciding policy or pricing.",
    icon: Cpu,
    milestone: "M2",
  },
  {
    title: "Settle",
    description: "Constrained 4-operation transaction with explicit user and provider approval.",
    icon: LockKeyhole,
    milestone: "M4–M5",
  },
  {
    title: "Prove",
    description: "Independent ledger-level reconciliation and public-safe verifiable receipts.",
    icon: FileCheck2,
    milestone: "M6",
  },
] as const;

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

export default function HomePage() {
  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <div className="mb-2 flex items-center gap-2">
            <Badge variant="brand">Milestone 1 Foundation</Badge>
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
          Inspection Workspace
          <ArrowRight className="h-4 w-4" aria-hidden="true" />
        </Link>
      </div>

      <Alert variant="warning" title="Application Shell Active — No Live Settlement Yet">
        This build establishes the verified repository foundation, design system, and dashboard
        shell. Live Stellar Testnet reads, wallet signing, quote orchestration, and ledger
        verification are intentionally not mocked and will ship incrementally across Milestones 2–6.
      </Alert>

      {/* Architecture Readiness Grid */}
      <section
        aria-label="Core recovery pipeline"
        className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4"
      >
        {PILLARS.map((pillar) => {
          const Icon = pillar.icon;
          return (
            <Card key={pillar.title}>
              <CardHeader className="pb-2">
                <div className="flex items-center justify-between">
                  <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-brand-subtle text-brand">
                    <Icon className="h-4 w-4" aria-hidden="true" />
                  </div>
                  <span className="rounded bg-surface-muted px-2 py-0.5 font-mono text-[11px] font-medium text-ink-muted">
                    {pillar.milestone}
                  </span>
                </div>
                <CardTitle className="mt-2">{pillar.title}</CardTitle>
              </CardHeader>
              <CardContent>
                <p className="text-xs leading-5 text-ink-secondary">{pillar.description}</p>
              </CardContent>
            </Card>
          );
        })}
      </section>

      {/* Two-Column System Overview */}
      <div className="grid gap-6 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader>
            <CardTitle>Deterministic Recovery Dispositions</CardTitle>
            <CardDescription>
              Every inspected claimable balance maps to one of five typed outcomes before any quote
              or signing step is permitted.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-2.5">
            {DISPOSITIONS.map((item) => (
              <div
                key={item.name}
                className="flex flex-col gap-1.5 rounded-lg border border-border bg-canvas px-3.5 py-2.5 sm:flex-row sm:items-center sm:justify-between"
              >
                <Badge variant={item.variant} className="w-fit font-mono">
                  {item.name}
                </Badge>
                <span className="text-xs text-ink-secondary sm:text-right">{item.detail}</span>
              </div>
            ))}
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
              <div className="flex items-center justify-between text-[11px]">
                <span className="text-ink-muted">Domain layer</span>
                <span className="font-mono font-medium text-ink">src/domain/</span>
              </div>
              <div className="mt-1.5 flex items-center justify-between text-[11px]">
                <span className="text-ink-muted">Stellar adapter</span>
                <span className="font-mono font-medium text-ink">src/stellar/</span>
              </div>
              <div className="mt-1.5 flex items-center justify-between text-[11px]">
                <span className="text-ink-muted">Core orchestration</span>
                <span className="font-mono font-medium text-ink">src/core/</span>
              </div>
            </div>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}

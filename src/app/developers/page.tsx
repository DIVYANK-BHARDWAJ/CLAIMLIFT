import { Code2, Cpu, Database, LockKeyhole, ShieldCheck } from "lucide-react";
import { PageHeader } from "@/components/layout/page-header";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui";
import { STELLAR_TESTNET_HORIZON_URL, STELLAR_TESTNET_PASSPHRASE } from "@/config/env";

const API_ENDPOINTS = [
  { method: "GET", path: "/api/v1/claims?accountId=G...", desc: "List & diagnose pending claims" },
  {
    method: "POST",
    path: "/api/v1/claims/inspect",
    desc: "Inspect account or single claimable balance",
  },
  { method: "POST", path: "/api/v1/quotes", desc: "Request quote for eligible claim" },
  { method: "GET", path: "/api/v1/quotes/[id]", desc: "Retrieve quote terms and expiry" },
  { method: "GET", path: "/api/v1/attempts", desc: "List attempts with optional status filter" },
  { method: "POST", path: "/api/v1/attempts", desc: "Accept quote & create attempt idempotently" },
  {
    method: "POST",
    path: "/api/v1/attempts/[id]/draft",
    desc: "Draft canonical 4-op TX & persist expected hash",
  },
  {
    method: "POST",
    path: "/api/v1/attempts/[id]/sign",
    desc: "Verify recipient sig & apply provider co-signature",
  },
  {
    method: "POST",
    path: "/api/v1/attempts/[id]/submit",
    desc: "Submit dual-signed TX once (hash-first)",
  },
  {
    method: "POST",
    path: "/api/v1/attempts/[id]/reconcile",
    desc: "Reconcile UNKNOWN attempt by expected TX hash",
  },
  { method: "POST", path: "/api/v1/attempts/[id]/cancel", desc: "Cancel before signing completes" },
  { method: "GET", path: "/api/v1/receipts/[hash]", desc: "Fetch stored verified receipt" },
  {
    method: "POST",
    path: "/api/v1/verify",
    desc: "Independently decode & verify live Testnet TX",
  },
  { method: "GET", path: "/api/v1/summary", desc: "Read runtime recovery summary counts" },
] as const;

const INTEGRATION_PORTS = [
  { name: "QuoteRepository", layer: "src/core/ports/repositories.ts" },
  { name: "AttemptRepository", layer: "src/core/ports/repositories.ts" },
  { name: "ReceiptRepository", layer: "src/core/ports/repositories.ts" },
  { name: "IdempotencyStore", layer: "src/core/ports/repositories.ts" },
  { name: "AttemptLeaseStore", layer: "src/core/ports/repositories.ts" },
  { name: "ProviderCatalogPort", layer: "src/core/ports/provider.ts" },
  { name: "ProviderSignerPort", layer: "src/core/ports/provider.ts" },
  { name: "StellarSubmitterPort", layer: "src/core/ports/provider.ts" },
] as const;

export default function DevelopersPage() {
  return (
    <div className="animate-fade-up space-y-10">
      <PageHeader
        eyebrow="Developer Reference"
        title={
          <>
            Developers &amp; <span className="text-[#9b6df6] italic">Integration</span>
          </>
        }
        description="Typed REST endpoints, repository ports for PostgreSQL integration, and deterministic recovery boundaries for Stellar Testnet."
      />

      {/* Network Constants */}
      <div className="grid divide-y divide-white/[0.07] rounded-2xl border border-white/[0.08] bg-[#09090f]/90 md:grid-cols-3 md:divide-x md:divide-y-0">
        <div className="p-6">
          <div className="flex items-center gap-2 text-[10px] font-medium tracking-[0.16em] text-ink-muted uppercase">
            <ShieldCheck className="h-3.5 w-3.5 text-status-eligible" aria-hidden="true" />
            <span>Network Passphrase</span>
          </div>
          <p className="mt-3 font-mono text-[13px] break-all text-[#f2f0f7]">
            {STELLAR_TESTNET_PASSPHRASE}
          </p>
        </div>
        <div className="p-6">
          <div className="flex items-center gap-2 text-[10px] font-medium tracking-[0.16em] text-ink-muted uppercase">
            <Cpu className="h-3.5 w-3.5 text-[#9b6df6]" aria-hidden="true" />
            <span>Horizon Endpoint</span>
          </div>
          <p className="mt-3 font-mono text-[13px] break-all text-[#f2f0f7]">
            {STELLAR_TESTNET_HORIZON_URL}
          </p>
        </div>
        <div className="p-6">
          <div className="flex items-center gap-2 text-[10px] font-medium tracking-[0.16em] text-ink-muted uppercase">
            <LockKeyhole className="h-3.5 w-3.5 text-status-testnet" aria-hidden="true" />
            <span>Signing Policy</span>
          </div>
          <p className="mt-3 text-[13px] leading-relaxed font-light text-[#a8a4b8]">
            Canonical 4-operation atomic TX only. No blind signing, memos, or fee-bump envelopes.
          </p>
        </div>
      </div>

      {/* API Routes Table */}
      <Card className="overflow-hidden">
        <CardHeader>
          <div className="flex items-center gap-2.5">
            <Code2 className="h-4 w-4 text-[#9b6df6]" aria-hidden="true" />
            <CardTitle>REST API Endpoints</CardTitle>
          </div>
          <CardDescription>
            Thin Next.js route handlers delegating directly to pure domain &amp; core services
          </CardDescription>
        </CardHeader>
        <CardContent className="p-0">
          <div className="divide-y divide-white/[0.07] border-t border-white/[0.07]">
            {API_ENDPOINTS.map((ep) => (
              <div
                key={`${ep.method}-${ep.path}`}
                className="flex flex-col gap-2 px-6 py-3.5 text-xs transition-colors hover:bg-white/[0.015] sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="flex min-w-0 items-center gap-3.5">
                  <span
                    className={
                      ep.method === "GET"
                        ? "w-12 shrink-0 rounded-full border border-status-eligible-border bg-status-eligible-bg py-0.5 text-center font-mono text-[10px] font-medium text-status-eligible"
                        : "w-12 shrink-0 rounded-full border border-white/[0.14] bg-white/[0.04] py-0.5 text-center font-mono text-[10px] font-medium text-[#cbb4fb]"
                    }
                  >
                    {ep.method}
                  </span>
                  <code className="truncate font-mono text-[12.5px] text-[#f2f0f7]">{ep.path}</code>
                </div>
                <span className="text-[12.5px] font-light text-ink-muted sm:text-right">
                  {ep.desc}
                </span>
              </div>
            ))}
          </div>
        </CardContent>
      </Card>

      {/* Integration Ports */}
      <Card className="overflow-hidden">
        <CardHeader>
          <div className="flex items-center gap-2.5">
            <Database className="h-4 w-4 text-[#9b6df6]" aria-hidden="true" />
            <CardTitle>Persistence &amp; Provider Ports</CardTitle>
          </div>
          <CardDescription>
            Member 2 plugs PostgreSQL repositories and live provider inventory into these interfaces
            without modifying recovery orchestration
          </CardDescription>
        </CardHeader>
        <CardContent className="p-0">
          <div className="grid border-t border-white/[0.07] text-xs sm:grid-cols-2 lg:grid-cols-4">
            {INTEGRATION_PORTS.map((port, idx) => (
              <div
                key={port.name}
                className={`p-5 transition-colors hover:bg-white/[0.015] ${
                  idx < 4 ? "border-b border-white/[0.07]" : ""
                } ${idx === 4 || idx === 5 ? "border-b border-white/[0.07] lg:border-b-0" : ""} ${
                  idx === 6 ? "border-b border-white/[0.07] sm:border-b-0" : ""
                } ${idx % 4 !== 3 ? "lg:border-r lg:border-white/[0.07]" : ""} ${
                  idx % 2 === 0 ? "sm:border-r sm:border-white/[0.07]" : ""
                }`}
              >
                <p className="font-mono text-[12.5px] text-[#f2f0f7]">{port.name}</p>
                <p className="mt-1.5 font-mono text-[11px] text-ink-muted">{port.layer}</p>
              </div>
            ))}
          </div>
        </CardContent>
      </Card>
    </div>
  );
}

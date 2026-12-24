import { Code2, Cpu, Database, LockKeyhole, ShieldCheck } from "lucide-react";
import { Badge, Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui";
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
    <div className="animate-fade-up space-y-6">
      <div>
        <div className="mb-2 flex items-center gap-2">
          <Badge variant="brand">Developer Reference</Badge>
          <Badge variant="testnet">Testnet Only</Badge>
        </div>
        <h1 className="text-2xl font-bold tracking-tight text-white sm:text-3xl">
          Developers & Integration Surface
        </h1>
        <p className="mt-1.5 max-w-2xl text-sm text-ink-secondary">
          Typed REST endpoints, repository ports for PostgreSQL integration, and deterministic
          recovery boundaries for Stellar Testnet.
        </p>
      </div>

      {/* Network Constants */}
      <div className="grid gap-4 md:grid-cols-3">
        <Card>
          <CardContent className="p-5">
            <div className="flex items-center gap-2 text-xs font-medium text-ink-muted">
              <ShieldCheck className="h-4 w-4 text-status-eligible" aria-hidden="true" />
              <span>Network Passphrase</span>
            </div>
            <p className="mt-2 font-mono text-xs break-all text-white">
              {STELLAR_TESTNET_PASSPHRASE}
            </p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-5">
            <div className="flex items-center gap-2 text-xs font-medium text-ink-muted">
              <Cpu className="h-4 w-4 text-purple-300" aria-hidden="true" />
              <span>Horizon Endpoint</span>
            </div>
            <p className="mt-2 font-mono text-xs break-all text-white">
              {STELLAR_TESTNET_HORIZON_URL}
            </p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-5">
            <div className="flex items-center gap-2 text-xs font-medium text-ink-muted">
              <LockKeyhole className="h-4 w-4 text-amber-300" aria-hidden="true" />
              <span>Signing Policy</span>
            </div>
            <p className="mt-2 text-xs text-ink-secondary">
              Canonical 4-operation atomic TX only. No blind signing, memos, or fee-bump envelopes.
            </p>
          </CardContent>
        </Card>
      </div>

      {/* API Routes Table */}
      <Card>
        <CardHeader>
          <div className="flex items-center gap-2">
            <Code2 className="h-5 w-5 text-purple-300" aria-hidden="true" />
            <CardTitle>REST API Endpoints</CardTitle>
          </div>
          <CardDescription>
            Thin Next.js route handlers delegating directly to pure domain & core services
          </CardDescription>
        </CardHeader>
        <CardContent>
          <div className="divide-y divide-border overflow-hidden rounded-xl border border-border bg-[#0b0717]/70">
            {API_ENDPOINTS.map((ep) => (
              <div
                key={`${ep.method}-${ep.path}`}
                className="flex flex-col gap-2 px-4 py-3 text-xs sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="flex min-w-0 items-center gap-3">
                  <span
                    className={
                      ep.method === "GET"
                        ? "w-12 shrink-0 rounded-md border border-status-eligible-border bg-status-eligible-bg py-0.5 text-center font-mono text-[10px] font-semibold text-status-eligible"
                        : "w-12 shrink-0 rounded-md border border-brand-border bg-brand-subtle py-0.5 text-center font-mono text-[10px] font-semibold text-purple-200"
                    }
                  >
                    {ep.method}
                  </span>
                  <code className="truncate font-mono text-white">{ep.path}</code>
                </div>
                <span className="text-ink-muted sm:text-right">{ep.desc}</span>
              </div>
            ))}
          </div>
        </CardContent>
      </Card>

      {/* Integration Ports */}
      <Card>
        <CardHeader>
          <div className="flex items-center gap-2">
            <Database className="h-5 w-5 text-purple-300" aria-hidden="true" />
            <CardTitle>Persistence & Provider Ports</CardTitle>
          </div>
          <CardDescription>
            Member 2 plugs PostgreSQL repositories and live provider inventory into these interfaces
            without modifying recovery orchestration
          </CardDescription>
        </CardHeader>
        <CardContent>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {INTEGRATION_PORTS.map((port) => (
              <div
                key={port.name}
                className="rounded-xl border border-border bg-[#0b0717]/70 p-3.5 text-xs"
              >
                <p className="font-mono font-semibold text-white">{port.name}</p>
                <p className="mt-1 font-mono text-[11px] text-ink-muted">{port.layer}</p>
              </div>
            ))}
          </div>
        </CardContent>
      </Card>
    </div>
  );
}

# CLAIMLIFT 2.0

Autonomous payment recovery infrastructure on the **Stellar blockchain** (**Testnet-first MVP**).

CLAIMLIFT diagnoses blocked issued-asset claimable balances, applies deterministic eligibility rules, coordinates user-approved dual-signature settlement, and independently verifies resulting ledger effects.

> **Network Scope:** Stellar **Testnet only**. Mainnet and real-value assets are explicitly out of scope for this MVP.
>
> **Status:** Milestones 1–6 (Member 1 scope) are complete. Member 2 integrates PostgreSQL persistence, authentication, live provider inventory, comprehensive QA, deployment, and monitoring via the ports in `src/core/ports/`.

---

## Architecture

```text
src/
├── app/
│   ├── page.tsx                  # Live dashboard overview & runtime metrics
│   ├── inspect/page.tsx          # Read-only Testnet claimable-balance inspection
│   ├── recover/page.tsx          # Quote review, dual-signing & reconciliation UI
│   ├── history/page.tsx          # Attempt history with status filtering
│   ├── receipts/page.tsx         # Independent transaction hash verifier
│   ├── receipts/[hash]/page.tsx  # Public ledger-verified receipt page
│   └── api/v1/                   # Thin REST handlers delegating to core/ and stellar/
├── components/
│   ├── ui/                       # Design-system primitives (Button, Card, Badge, Alert)
│   ├── layout/                   # DashboardShell, TestnetBanner, WalletButton
│   └── features/                 # Domain UI modules (inspect, recover, history, receipts)
├── config/                       # Testnet-only runtime config guards
├── core/                         # Orchestration, quotes, dual-sig, reconciliation & Member 2 ports
├── domain/                       # Pure TS types, decision engine, state machine & stroops math
├── lib/
│   └── wallet/                   # WalletAdapter interface + @creit.tech/stellar-wallets-kit v2
└── stellar/                      # Isolated Stellar SDK read, build, verify & receipt-verifier layer
tests/                            # Vitest unit & security tests
docs/                             # Architecture guides & Member 2 QA scenarios
```

---

## Local Setup

```bash
npm install
cp .env.example .env.local
# Set DATABASE_URL in .env.local to your local PostgreSQL instance
npx prisma migrate deploy
npm run dev
```

Open [http://localhost:3000](http://localhost:3000).

### Production Build

```bash
npx next build --webpack
```

_(Note: standard `next build` uses Turbopack; use `--webpack` in restricted loopback environments.)_

---

## Available Scripts

| Command                | Description                                  |
| ---------------------- | -------------------------------------------- |
| `npm run dev`          | Start Next.js development server             |
| `npm run build`        | Build production bundle                      |
| `npm run lint`         | Run ESLint across repository                 |
| `npm run typecheck`    | Run strict TypeScript check (`tsc --noEmit`) |
| `npm run format`       | Format files with Prettier                   |
| `npm run format:check` | Check Prettier formatting                    |
| `npm run test`         | Run Vitest suite                             |
| `npm run check`        | Run lint, typecheck, format check, and tests |

---

## Production Requirements & Worker Deployment

- **CSRF & Origin Protection:** In production (`NODE_ENV=production`), `CLAIMLIFT_CSRF_SECRET` (at least 32 characters) and `CLAIMLIFT_ALLOWED_ORIGINS` must be explicitly configured; the server fails closed without a valid secret.
- **Background Reconciliation Worker:** Run the durable reconciliation and quote-expiry sweeper as a dedicated Node process alongside the Next.js server (`npx tsx src/worker/run-worker.ts`), or trigger via an authenticated scheduler in serverless deployments.
- **Operational Kill Switches:** `CLAIMLIFT_KILL_QUOTES`, `CLAIMLIFT_KILL_PROVIDER_SIGNING`, `CLAIMLIFT_KILL_SUBMISSION`, `CLAIMLIFT_KILL_RECONCILIATION`, and `CLAIMLIFT_KILL_SETTLEMENT` fail closed when set to `true`.

## Known Limitations

- **Stellar Testnet Only:** Mainnet (`Public Global Stellar Network ; September 2015`) is rejected across config, inspection, signing, and verification.
- **Single Provider Scope:** Only one team-controlled disposable Testnet provider is supported; no permissionless multi-provider marketplace exists.
- **No Independent Security Audit:** The codebase has not undergone an external third-party security audit.
- **Prettier CRLF Formatting:** Some pre-existing files use CRLF line endings and may trigger `npm run format:check` warnings unless normalized.

---

## Documentation

- [Domain Architecture & Rules](docs/domain-architecture.md)
- [Member 2 Test Scenarios](docs/recovery-test-scenarios.md)
- [Testnet Inspection Architecture](docs/testnet-inspection.md)
- [Wallet Adapter & Canonical TX](docs/wallet-and-transactions.md)
- [Recovery Orchestration Architecture](docs/recovery-orchestration.md)
- [Live Stellar Testnet E2E Evidence](docs/evidence/2026-12-25-testnet-e2e.md)

---

## Team Ownership

- **Member 1:** Frontend dashboard, wallet integration, claim inspection, deterministic decision engine, canonical TX builder/verifier, dual-signature coordination, hash-first reconciliation, and independent receipt verification.
- **Member 2:** PostgreSQL database implementation, authentication, live provider inventory, formal QA/testing, security audit, deployment, and monitoring.

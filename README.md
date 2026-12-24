# CLAIMLIFT 2.0

Autonomous payment recovery infrastructure on the **Stellar blockchain** (**Testnet-first MVP**).

CLAIMLIFT diagnoses blocked issued-asset claimable balances, applies deterministic eligibility rules, coordinates user-approved dual-signature settlement, and independently verifies resulting ledger effects.

> **Network Scope:** Stellar **Testnet only**. Mainnet and real-value assets are explicitly out of scope for this MVP.
>
> **Status:** Milestone 1 (repository and application foundation) is complete. Live Horizon reads, wallet signing, quote orchestration, and ledger verification will be implemented incrementally across Milestones 2–6. No fake signatures or simulated settlements are presented as live results.

---

## Architecture

The codebase strictly separates UI, pure domain logic, Stellar SDK adapters, and server-side orchestration:

```text
src/
├── app/                # Next.js App Router pages and layouts
├── components/
│   ├── ui/             # Reusable design-system primitives (Button, Card, Badge, Alert)
│   └── layout/         # Responsive dashboard shell and Testnet-only banner
├── config/             # Runtime environment validation (Testnet-only guard)
├── core/               # Server-side orchestration, signer boundary & Member 2 ports (M5+)
├── domain/             # Pure TypeScript domain types, decision engine & state machine (M2+)
├── lib/                # Client utilities and upcoming wallet adapter interface (M4+)
└── stellar/            # Isolated Stellar SDK read/build/verify adapters (M3+)
tests/                  # Vitest unit and negative test suites
```

---

## Local Setup

### Prerequisites

- Node.js `>= 22` (tested on `v25.6.1`)
- npm `>= 10`

### Installation

```bash
npm install
cp .env.example .env.local
```

### Development Server

```bash
npm run dev
```

Open [http://localhost:3000](http://localhost:3000).

---

## Available Scripts

| Command                | Description                                     |
| ---------------------- | ----------------------------------------------- |
| `npm run dev`          | Start the Next.js development server            |
| `npm run build`        | Build the production Next.js bundle             |
| `npm run start`        | Start the production server                     |
| `npm run lint`         | Run ESLint across the repository                |
| `npm run typecheck`    | Run strict TypeScript checking (`tsc --noEmit`) |
| `npm run format`       | Format files with Prettier                      |
| `npm run format:check` | Verify formatting without modifying files       |
| `npm run test`         | Run Vitest unit tests                           |
| `npm run check`        | Run lint, typecheck, format check, and tests    |

---

## Engineering Guardrails

- **Deterministic core:** No AI/LLM controls eligibility, pricing, signing, or settlement status.
- **Fail closed:** Missing ledger data, stale quotes, or unexpected network passphrases block progression.
- **No secrets in client bundles:** Server-only provider keys must never use the `NEXT_PUBLIC_` prefix or be committed.
- **Wallet adapter boundary:** `@creit.tech/stellar-wallets-kit` will sit behind a dedicated adapter interface in Milestone 4.

---

## Team Ownership

- **Member 1:** Frontend dashboard, wallet integration, claim inspection, deterministic decision engine, recovery orchestration, transaction construction/validation, dual-signature coordination, reconciliation, and receipt verification.
- **Member 2:** Database infrastructure, authentication, provider management, supporting APIs, QA, deployment, and monitoring.

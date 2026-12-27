# CLAIMLIFT 2.0

Autonomous payment-recovery infrastructure for **Stellar** issued-asset claimable balances (**Testnet-only MVP**).

CLAIMLIFT diagnoses why a recipient cannot claim a Stellar issued-asset claimable balance, classifies eligibility with a pure deterministic policy engine, coordinates a provider-funded atomic **4-operation dual-signature transaction**, reconciles uncertain outcomes hash-first, and independently verifies settlement directly against the Stellar Testnet ledger.

> **Network Scope:** Strictly **Stellar Testnet** (`Test SDF Network ; September 2015`). Mainnet endpoints, passphrases, and real-value assets are rejected across config, inspection, signing, and verification.
>
> **Decision Integrity:** Zero AI or LLM involvement in eligibility, pricing, transaction construction, signing, or settlement verification.

---

## Verified Live Testnet Evidence

Judges can independently verify the completed fresh Testnet recovery **without** running our local database or holding any private keys:

| Field                     | Verified Value                                                                                              |
| ------------------------- | ----------------------------------------------------------------------------------------------------------- |
| **Network**               | Stellar Testnet (`Test SDF Network ; September 2015`)                                                       |
| **Transaction Hash**      | `a813439a652495f45ece8c182f5005a6cbdda952d41dc856f1b4046339a82522`                                          |
| **Ledger Sequence**       | `#6466397` (closed `2026-12-27T07:14:05Z`)                                                                  |
| **Stellar Expert**        | https://stellar.expert/explorer/testnet/tx/a813439a652495f45ece8c182f5005a6cbdda952d41dc856f1b4046339a82522 |
| **Recipient**             | `GDBPI2642P7S7XIXHMYJGP2DKTETNZL4F745ND45TPD34F5REFZAOQJH`                                                  |
| **Provider**              | `GCP5WFBIBJRHZZGBPGT7OBVDVYYSSZONDHY52QD7KX7HXP5IM7YXMH45`                                                  |
| **Claimable Balance ID**  | `000000008c252d335b13953bf8f48c5355df750c4f234b9699cd02652cd6daa385b124e5`                                  |
| **Asset / Issuer**        | `TLIFT` / `GBH2QSM4VN4GSP6U4G7NAUHYCAEQKFS2PIWLP5VBTYH4DHHLCAF7B3XX`                                        |
| **Gross Claimed**         | `100.0000000 TLIFT` (`1000000000` stroops)                                                                  |
| **Provider XLM Funding**  | `0.5500000 XLM` (`5500000` stroops — outright transfer)                                                     |
| **Provider Compensation** | `0.1100000 TLIFT` (`1100000` stroops)                                                                       |
| **Recipient Net Amount**  | `99.8900000 TLIFT` (`998900000` stroops)                                                                    |
| **Network Fee Charged**   | `0.0000400 XLM` (`400` stroops)                                                                             |
| **Independent Verifier**  | `VERIFIED` (all 4 canonical ops + both Ed25519 signatures)                                                  |

Additional prior Testnet evidence (`ff3637c0...`, ledger `#6441147`, and `2b332889...`, ledger `#6436682`) is recorded in [docs/evidence/2026-12-25-testnet-e2e.md](docs/evidence/2026-12-25-testnet-e2e.md).

---

## 1. Problem Statement

On Stellar, receiving an issued asset (such as a stablecoin or token) requires an existing **trustline**, which increases the recipient's minimum XLM reserve by `0.5 XLM` (`5,000,000` stroops) plus transaction fees.

When a payment is sent as a **claimable balance** to an account that has **insufficient spendable XLM** (for example, `1.2 XLM` total with `1.0 XLM` base reserve → `0.2 XLM` spendable):

- Ordinary claiming **fails** because the account cannot satisfy the `0.5 XLM` trustline reserve delta and transaction fee.
- The recipient is stuck holding a valid on-ledger balance they cannot access without first obtaining XLM out-of-band.
- Sending XLM manually creates coordination risk: there is no atomic guarantee that the trustline will be created, the balance claimed, and the funding party compensated in a single transaction.

---

## 2. Solution & Recovery Lifecycle

CLAIMLIFT turns that failure mode into a deterministic, auditable, atomic recovery pipeline:

```mermaid
flowchart LR
  A["1. Inspect\nRead Horizon Testnet"] --> B["2. Diagnose\nPure TS Policy Engine"]
  B --> C["3. Quote\nAtomic XLM Reservation"]
  C --> D["4. Draft 4-Op TX\nPersist expectedTxHash"]
  D --> E["5. Dual-Sign\nRecipient + Provider"]
  E --> F["6. Submit Once\nHash-First Reconcile"]
  F --> G["7. Verify Receipt\nDecode XDR + 2 Sigs"]
```

Every claimable balance is classified into exactly one of five deterministic dispositions:

- `ELIGIBLE` — Provider-funded 4-operation recovery route is permitted.
- `ORDINARY` — Recipient already has enough spendable XLM (or trustline) and does not need provider funding.
- `BLOCKED` — Claim or account condition prevents recovery (e.g., expired balance, unauthorized issuer, missing account).
- `UNSUPPORTED` — Outside MVP scope (e.g., native XLM claimable balance or unsupported asset control flags).
- `UNAVAILABLE` — Live provider, inventory, or fresh ledger data is currently unavailable (never fabricated as eligible).

---

## 3. Canonical Four-Operation Atomic Transaction

Every recovery builds **exactly four operations** in **strict order** inside a single non-fee-bump transaction with **no memo** and **finite time bounds**. The outer source account is the provider so the recipient pays zero pre-existing XLM fees:

1. **`PAYMENT_XLM_TO_RECIPIENT`** — Provider transfers the agreed XLM amount outright to the recipient (not native reserve sponsorship).
2. **`CHANGE_TRUST`** — Recipient establishes the trustline for the exact `assetCode:assetIssuer`.
3. **`CLAIM_CLAIMABLE_BALANCE`** — Recipient claims the exact `balanceId`.
4. **`PAYMENT_ASSET_TO_PROVIDER`** — Recipient pays the agreed issued-asset compensation to the provider.

All four operations succeed together or fail atomically together. All financial math uses exact integer **stroops** (`BigInt`, `1 XLM = 10,000,000 stroops`) with zero floating-point arithmetic.

---

## 4. Dual-Signature Security Model

1. The backend drafts the canonical 4-op transaction and persists `expectedTxHash` before signing.
2. The recipient reviews all four decoded operations and explicitly signs via their connected Testnet wallet (`@creit.tech/stellar-wallets-kit`). Private keys never touch the server.
3. The backend re-validates the recipient-signed XDR, verifies the hash matches `expectedTxHash`, and runs `verifyPreSignConditions()` against a **fresh** Horizon ledger read and PostgreSQL reservation state.
4. Only if every check passes does the isolated server-side provider signer (`PROVIDER_SIGNER_SECRET_KEY`) co-sign.
5. Both Ed25519 signatures are cryptographically verified against the **exact same transaction body hash** before broadcasting once.
6. If broadcast times out, the attempt transitions to `UNKNOWN` and reconciles by `expectedTxHash` — never blindly resubmitting.

See [docs/SECURITY_MODEL.md](docs/SECURITY_MODEL.md) for the complete threat model.

---

## 5. Architecture

```text
src/
├── app/
│   ├── page.tsx                  # Editorial overview & live runtime summary
│   ├── inspect/page.tsx          # Read-only Testnet account & claim diagnosis
│   ├── recover/page.tsx          # Quote review, dual-signing & reconciliation flow
│   ├── history/page.tsx          # Authenticated attempt history & status filters
│   ├── receipts/page.tsx         # Independent transaction hash verifier
│   ├── receipts/[hash]/page.tsx  # Public ledger-verified receipt page
│   ├── developers/page.tsx       # API endpoints & integration port reference
│   └── api/v1/                   # 20 thin REST route handlers
├── components/                   # Editorial UI primitives, shell & feature views
├── config/                       # Strict Testnet-only env & kill-switch guards
├── core/                         # Orchestration, quotes, dual-sig, pre-sign recheck,
│                                 # reconciliation, worker, auth, rate limiting & ports
├── db/                           # Prisma v6 repositories, inventory & leases
├── domain/                       # Pure TS types, policy engine, state machine & stroops math
├── lib/wallet/                   # WalletAdapter + @creit.tech/stellar-wallets-kit v2
└── stellar/                      # Isolated Horizon read adapter, TX builder/verifier &
                                  # dual-sig independent receipt verifier
prisma/                           # PostgreSQL schema (16 models) & 5 UTC migrations
scripts/                          # Disposable Testnet fixture & hardened provider seed scripts
tests/                            # Vitest unit, security, DB & concurrency suites
docs/                             # Judge demo, security model, pitch & architecture docs
```

---

## 6. Technology Stack

- **Frontend:** Next.js 16 (App Router), React 19, TypeScript (strict), Tailwind CSS v4, Framer Motion, Lucide Icons
- **Blockchain:** `@stellar/stellar-sdk` v17, `@creit.tech/stellar-wallets-kit` v2 (Testnet only)
- **Persistence:** PostgreSQL 16 + Prisma v6 (16 domain models, 5 migrations)
- **Testing:** Vitest v4 (isolated `claimlift_test` database)

---

## 7. Quick Start (Local Setup & Verification)

> Judges do **not** need our `.env.local` or any private keys to install, test, or verify historical Testnet transactions.

### A. Install & Configure

```bash
git clone https://github.com/DIVYANK-BHARDWAJ/CLAIMLIFT.git
cd CLAIMLIFT
npm install
cp .env.example .env.local
```

Ensure `.env.local` points to your local PostgreSQL instance (default matches `.env.example`):

```env
NEXT_PUBLIC_STELLAR_NETWORK=TESTNET
NEXT_PUBLIC_STELLAR_NETWORK_PASSPHRASE="Test SDF Network ; September 2015"
NEXT_PUBLIC_HORIZON_URL=https://horizon-testnet.stellar.org
DATABASE_URL="postgresql://postgres:postgres@localhost:5432/claimlift_dev?schema=public"
```

### B. Start PostgreSQL & Apply Migrations

If you do not already have PostgreSQL 16 running on port `5432`:

```bash
docker run --name claimlift-pg -e POSTGRES_PASSWORD=postgres -e POSTGRES_DB=claimlift_dev -p 5432:5432 -d postgres:16-alpine
```

Apply all 5 Prisma migrations:

```bash
npx prisma migrate deploy
```

### C. Run Automated Tests (Isolated Database)

Create an isolated test database so development data is never cleared by test hooks:

```bash
createdb -h localhost -U postgres claimlift_test
DATABASE_URL="postgresql://postgres:postgres@localhost:5432/claimlift_test" npx prisma migrate deploy
DATABASE_URL="postgresql://postgres:postgres@localhost:5432/claimlift_test" \
TEST_DATABASE_URL="postgresql://postgres:postgres@localhost:5432/claimlift_test" \
npm test
```

### D. Run the Application

```bash
npx next dev --webpack
```

Open [http://localhost:3000](http://localhost:3000).

_(Optional reconciliation worker in a separate terminal:)_

```bash
DATABASE_URL="postgresql://postgres:postgres@localhost:5432/claimlift_dev?schema=public" \
npx --yes tsx src/worker/run-worker.ts
```

### E. Independently Verify the Completed Testnet Transaction

With the app running:

```bash
curl -sS -X POST -H "Content-Type: application/json" \
  -d '{"txHash":"a813439a652495f45ece8c182f5005a6cbdda952d41dc856f1b4046339a82522"}' \
  http://localhost:3000/api/v1/verify
```

Or open the public receipt page:

```text
http://localhost:3000/receipts/a813439a652495f45ece8c182f5005a6cbdda952d41dc856f1b4046339a82522
```

### F. Run a Brand-New Live Testnet Recovery (Optional)

Requires a disposable Testnet provider keypair (`PROVIDER_SIGNER_SECRET_KEY=S...` in `.env.local`, **never** committed), a funded low-XLM Testnet recipient account, and manual browser wallet approval. Full step-by-step commands are in [docs/testnet-e2e-runbook.md](docs/testnet-e2e-runbook.md).

---

## 8. Available Scripts

| Command                     | Description                                  |
| --------------------------- | -------------------------------------------- |
| `npm run dev`               | Start Next.js development server             |
| `npx next build --webpack`  | Build production bundle (webpack mode)       |
| `npm run lint`              | Run ESLint across repository                 |
| `npm run typecheck`         | Run strict TypeScript check (`tsc --noEmit`) |
| `npm run format:check`      | Check Prettier formatting                    |
| `npm run test`              | Run Vitest suite                             |
| `npm run db:migrate:deploy` | Apply Prisma migrations                      |

---

## 9. Known Limitations

- **Stellar Testnet Only:** Mainnet (`Public Global Stellar Network ; September 2015`) is rejected everywhere.
- **Single Provider Scope:** MVP supports one team-controlled disposable Testnet provider, not a permissionless multi-provider marketplace.
- **No External Security Audit:** The repository has not undergone an independent third-party audit.
- **Horizon Latency Sensitivity:** Readiness checks use a `2500ms` Horizon timeout, which can briefly return HTTP `503` during public Testnet latency spikes.

---

## 10. Documentation

- [Judge Demo Guide](docs/JUDGE_DEMO_GUIDE.md)
- [Security & Threat Model](docs/SECURITY_MODEL.md)
- [Why CLAIMLIFT](docs/WHY_CLAIMLIFT.md)
- [Ecosystem Validation & Outreach](docs/ECOSYSTEM_VALIDATION.md)
- [Hackathon Pitch & Q&A](docs/HACKATHON_PITCH.md)
- [Reproducible Testnet E2E Runbook](docs/testnet-e2e-runbook.md)
- [Domain Architecture & Rules](docs/domain-architecture.md)
- [Recovery Orchestration Architecture](docs/recovery-orchestration.md)
- [Wallet Adapter & Canonical TX](docs/wallet-and-transactions.md)
- [Prior Testnet E2E Evidence](docs/evidence/2026-12-25-testnet-e2e.md)
- [OpenAPI 3.1 Specification](docs/openapi.yaml)

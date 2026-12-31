<h1 align="center">ClaimLift 2.0</h1>

<p align="center"><strong>Find pending Stellar payments. See what’s blocking them. Claim what you can.</strong></p>

<p align="center">
  <a href="#run-locally">Run locally</a> ·
  <a href="https://www.youtube.com/watch?v=UNXO7PL67T8">▶ Watch the demo</a> ·
  <a href="#verify-a-recovery">Verify a recovery</a> ·
  <a href="docs/openapi.yaml">API</a> ·
  <a href="#11-documentation-index">Docs</a>
</p>

<p align="center">
  <a href="https://www.youtube.com/watch?v=UNXO7PL67T8">
    <img src="https://i.ytimg.com/vi/UNXO7PL67T8/mqdefault.jpg" width="560" alt="Play the ClaimLift demo on YouTube — unlock stuck tokens on Stellar Testnet">
  </a>
</p>

Someone sent you **100 tokens**, but your wallet needs more XLM before it can accept them. ClaimLift checks your account, explains the missing requirement and shows what you would receive before you sign.

> **Stellar Testnet only.** Use test assets. Never enter a wallet secret or recovery phrase into ClaimLift.

## Run locally

**You need** [Git](https://git-scm.com/downloads), [Node.js 24 LTS with npm](https://nodejs.org/en/download) and [Docker Desktop](https://www.docker.com/products/docker-desktop/) or a local Docker Engine. Start Docker and wait until it’s running. You’ll need internet access for Stellar Testnet.

### 1. Copy these four lines

Open **PowerShell** on Windows or **Terminal** on macOS/Linux in a folder where you want the project. Run each line in order. Use a fresh clone and skip all manual environment setup.

```sh
git clone https://github.com/DIVYANK-BHARDWAJ/CLAIMLIFT.git
cd CLAIMLIFT
npm ci
node scripts/local-start.mjs
```

The [launcher](scripts/local-start.mjs) starts PostgreSQL 16 on your computer, generates local credentials, applies the Prisma migrations and starts the web app. The first run downloads a database image. Leave the terminal open.

### 2. Try it without a wallet

Open **[localhost:3000/inspect](http://localhost:3000/inspect)** once Next.js says it’s ready. Paste this public address from a recorded Testnet recovery and select **Inspect Account**.

```text
GDBPI2642P7S7XIXHMYJGP2DKTETNZL4F745ND45TPD34F5REFZAOQJH
```

Look for a ledger number and account status. **Zero pending claims is a valid result.** The example payment was already claimed. Testnet accounts and history can also disappear after resets. You can inspect any current Testnet public address beginning with `G`.

[Open the dashboard](http://localhost:3000) · [Check API health](http://localhost:3000/api/v1/health) · [Check dependencies](http://localhost:3000/api/v1/ready)

### 3. Start the worker for recovery testing

For background reconciliation and quote expiry, open a second terminal **inside the CLAIMLIFT folder** after step 1 is ready. Run this command and leave it open. It uses the same local database and downloads `tsx` if needed.

```sh
node scripts/local-start.mjs worker
```

**What’s included?** You can inspect accounts and check historical transactions without a Neon account or signing keys. A new claim needs an eligible balance and a Testnet wallet. The isolated preview leaves provider signing and demo issuance disabled. For those features use the [Testnet setup guide](docs/testnet-e2e-runbook.md) in a separately configured checkout.

<details>
<summary><strong>Stop, restart or fix a setup problem</strong></summary>

Press **Ctrl+C** in each running terminal. Stop the database with `docker stop claimlift-preview-pg`. Your local data stays in the container.

Next time, start Docker, open the project folder and run `node scripts/local-start.mjs` again. Repeat step 3 if needed.

| What you see | What to do |
| --- | --- |
| `git`, `node` or `npm` is missing | Install the tools above and reopen the terminal. |
| `package.json` is missing | Run `cd CLAIMLIFT` from the folder where you cloned it. |
| Docker connection error | Start Docker Desktop, use Linux containers and check `docker info`. |
| Port already in use | Stop the previous preview or free ports 3000 and 55433. |
| Active environment files detected | Use a fresh clone in a new folder. Keep existing secrets in their original checkout. |
| Health works but readiness fails | Check Docker, the worker and your connection to Stellar Testnet Horizon. |
| Provider unavailable | Expected on a fresh local database. No provider funds or issuer keys are bundled. |

</details>

## How ClaimLift chooses a route

A **trustline** lets a Stellar account hold a specific token from a specific issuer. Opening one can require extra XLM to stay in the account as a reserve.

| Your wallet | Recommended action | Provider fee |
| --- | --- | --- |
| Already able to receive the asset | Claim directly | None |
| Missing the trustline, with enough XLM | Create the trustline and claim together | None |
| Short on XLM, with an eligible claim and available provider | Review a funding quote and sign with the provider | Shown before signing |
| Claim blocked or unsupported | Review the reason before continuing | No transaction |

Network fees can still apply. The wallet signs the transaction. ClaimLift uses deterministic rules for eligibility, pricing and verification.

## Verify a recovery

**100 TLIFT claimed → 0.11 TLIFT paid to the provider → 99.89 TLIFT received.** The provider transferred 0.55 XLM to the recipient. All four operations settled together in Testnet ledger **6,466,397**.

[View the historical transaction on Stellar Expert](https://stellar.expert/explorer/testnet/tx/a813439a652495f45ece8c182f5005a6cbdda952d41dc856f1b4046339a82522)

To check it through your local API, keep the app running and paste this in another terminal. No wallet is needed.

```sh
node -e "fetch('http://localhost:3000/api/v1/verify',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({txHash:'a813439a652495f45ece8c182f5005a6cbdda952d41dc856f1b4046339a82522'})}).then(r=>r.json()).then(console.log)"
```

Look for `VERIFIED` if Horizon still serves the transaction. A historical hash cannot be used to claim the same balance again.

<details>
<summary>Transaction details and prior evidence</summary>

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
| **Signatures**            | Both recipient and provider Ed25519 signatures verified on the same body hash                               |
| **Independent Verifier**  | `VERIFIED` (all 4 canonical operations + both Ed25519 signatures)                                           |

_(Additional prior historical Testnet evidence — `ff3637c0...` at ledger `#6441147` and `2b332889...` at ledger `#6436682` — is recorded in [docs/evidence/2026-12-25-testnet-e2e.md](docs/evidence/2026-12-25-testnet-e2e.md). Executing a **new** live recovery requires a funded disposable Testnet provider keypair and explicit manual wallet approval.)_

</details>

## 1. Problem Statement

Receiving an issued asset on Stellar requires an existing **trustline**, which adds `0.5 XLM` (`5,000,000` stroops) to the recipient's minimum reserve plus transaction fees.

When an issued-asset payment is delivered as a **claimable balance** to an account with insufficient spendable XLM (for example, `1.2 XLM` total with `1.0 XLM` base reserve → `0.2 XLM` spendable):

- Ordinary claiming fails because the account cannot cover the trustline reserve delta and transaction fee.
- The recipient holds a valid on-ledger claimable balance they cannot access without obtaining XLM out-of-band.
- Manual XLM top-ups introduce non-atomic coordination risk: there is no single-transaction guarantee that the trustline is created, the balance claimed, and the funding party compensated.

---

## 2. Recovery Lifecycle

The provider-funded route follows this sequence. Direct and self-funded claims skip provider reservation and co-signing.

```mermaid
flowchart LR
  A["1. Inspect\nHorizon Testnet"] --> B["2. Diagnose\nPure Policy Engine"]
  B --> C["3. Reserve\nAtomic Inventory"]
  C --> D["4. Draft 4-Op TX\nPersist expectedTxHash"]
  D --> E["5. Recipient Sign\nBrowser Wallet"]
  E --> F["6. Pre-Sign Recheck\nFresh Ledger + DB"]
  F --> G["7. Provider Co-Sign\nSame Body Hash"]
  G --> H["8. Submit Once\nHash-First Reconcile"]
  H --> I["9. Verify Receipt\nXDR + 2 Sigs"]
```

Every claimable balance is classified into exactly one of five deterministic dispositions:

- **`ELIGIBLE`** — Provider-funded 4-operation recovery route is permitted.
- **`ORDINARY`** — Recipient already has sufficient spendable XLM (or trustline) and can self-claim without provider funding.
- **`BLOCKED`** — Claim or account condition prevents recovery (e.g., expired balance, `ALREADY_CLAIMED`, missing account, unauthorized issuer trustline).
- **`UNSUPPORTED`** — Outside MVP scope (e.g., native XLM claimable balance or unsupported asset control flags).
- **`UNAVAILABLE`** — Live provider, inventory, or fresh ledger data is unavailable (never fabricated as eligible).

In addition to the provider-funded recovery route (Route C), the backend also supports durable self-recovery routes for accounts that can claim directly or fund their own trustline (`/api/v1/claims/self-recovery-draft` and `/api/v1/claims/self-recovery-submit`).

---

## 3. Canonical Four-Operation Transaction & Security Model

Every provider-funded recovery constructs **exactly four operations** in **strict order** inside a single non-fee-bump transaction with **no memo** (`MemoNone`) and **finite time bounds**. The outer source account is the provider so the recipient needs no pre-existing spendable XLM for fees:

1. **`PAYMENT_XLM_TO_RECIPIENT`** — Provider transfers the agreed XLM amount outright to the recipient (not native reserve sponsorship).
2. **`CHANGE_TRUST`** — Recipient establishes the trustline for the exact `assetCode:assetIssuer`.
3. **`CLAIM_CLAIMABLE_BALANCE`** — Recipient claims the exact `balanceId`.
4. **`PAYMENT_ASSET_TO_PROVIDER`** — Recipient pays the agreed issued-asset compensation to the provider.

Security properties enforced in code:

- **Atomicity:** All four operations succeed together or revert together on-ledger.
- **Exact integer arithmetic:** All financial, reserve, liability, and fee calculations use `BigInt` stroops (`1 XLM = 10,000,000` stroops); no floating-point math.
- **Dual Ed25519 signature binding:** Both recipient and provider signatures are cryptographically verified against the exact same persisted `expectedTxHash`. No arbitrary or mutated XDR is ever signed.
- **Pre-sign ledger & DB recheck:** Immediately before provider co-signing, `verifyPreSignConditions()` re-reads fresh Horizon Testnet state, checks quote validity/expiry, confirms the claim is unclaimed, trustline absent, provider `ACTIVE`, and reservation `RESERVED`.
- **Hash-first reconciliation (no blind rebroadcast):** `expectedTxHash` is persisted before submission. Timeouts or ambiguous responses transition the attempt to `UNKNOWN` and enqueue a durable `ReconciliationJob` rather than resubmitting blindly.
- **Independent receipt verification:** `POST /api/v1/verify` and `/receipts/[hash]` fetch the transaction directly from Horizon Testnet, decode `envelope_xdr`, verify all four canonical operations, verify both Ed25519 signatures, and bind `account_credited` effects to the exact recipient/provider accounts.
- **HTTP & API hardening:** Strict `Content-Security-Policy` (no `unsafe-eval`, explicit `connect-src` allowlist, `frame-ancestors 'none'`, `object-src 'none'`), `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy`, `Permissions-Policy`, `64 KiB` JSON body cap (`413`), prototype-pollution key rejection, safe cookie parsing, strict URL/hash allowlists (`sanitizeExternalHttpsUrl`, `isSafeTxHash`), fail-closed CSRF secret in production, trusted-proxy right-to-left `X-Forwarded-For` handling, and PostgreSQL-backed rate limiting.
- **Concurrency-safe demo faucet:** `POST /api/v1/demo/claim` is **fail-closed** unless `DEMO_CLAIM_ENABLED=true` and uses PostgreSQL `pg_advisory_xact_lock` with two-phase `RESERVED` → `CREATED` / `FAILED` / `UNKNOWN` slot tracking.

See [docs/SECURITY_MODEL.md](docs/SECURITY_MODEL.md) for the full threat model.

---

## 4. Architecture & Repository Counts

```mermaid
flowchart TB
  Browser["Next.js 16 App Router\nReact 19 + Wallet Kit v2"] --> API["24 REST Route Handlers\n/api/v1/*"]
  API --> Core["src/core/\nOrchestration, Auth, Dual-Sig,\nRate Limiting, Pre-Sign Recheck"]
  Core --> Domain["src/domain/\nPure TS Policy Engine, State Machine,\nBigInt Stroops Math"]
  Core --> Stellar["src/stellar/\nHorizon Read Adapter, TX Builder/Verifier,\nDual-Sig Receipt Verifier"]
  Core --> DB["src/db/ + Prisma v6\n19 Models · 9 Migrations · 20 Tables"]
  DB --> Neon["PostgreSQL / Neon\nPooled runtime + Direct migrations"]
  Worker["Dedicated Worker Process\nsrc/worker/run-worker.ts"] --> DB
  Worker --> Stellar
  Stellar --> Horizon["Stellar Testnet Horizon"]
```

Verified repository counts (audited from source):

| Component                    | Count  | Location                                            |
| ---------------------------- | ------ | --------------------------------------------------- |
| **API route handlers**       | **24** | `src/app/api/v1/**/route.ts`                        |
| **Prisma models**            | **19** | `prisma/schema.prisma`                              |
| **Prisma migrations**        | **9**  | `prisma/migrations/`                                |
| **Public PostgreSQL tables** | **20** | 19 model tables + `_prisma_migrations`              |
| **Vitest test files**        | **20** | `tests/*.test.ts` (8 DB-independent + 12 DB-backed) |

---

## 5. Technology Stack

- **Framework & UI:** Next.js `^16.2.0` (App Router), React `^19.2.0`, TypeScript `^5.9.0` (strict), Tailwind CSS `^4.1.0`, Framer Motion `^15.0.3`, Lucide React `^0.577.0`
- **Blockchain & Wallets:** `@stellar/stellar-sdk` `^17.5.0`, `@creit.tech/stellar-wallets-kit` `^2.8.0` (Testnet only)
- **Database & ORM:** PostgreSQL 16 (local or Neon), Prisma / `@prisma/client` `^6.19.3`
- **Testing & Quality:** Vitest `^4.0.0`, ESLint `^9.39.0`, Prettier `^3.6.0`

---

## 6. Deployment Architecture

The production-style topology separates four components:

1. **Next.js Application & API (`src/app/`):** Serves UI routes and the 24 stateless `/api/v1/*` handlers.
2. **Neon PostgreSQL (or PostgreSQL 16):** Authoritative durable store. Runtime uses the pooled `-pooler` endpoint (`DATABASE_URL`, auto-sets `pgbouncer=true`); Prisma CLI migrations use the direct non-pooler endpoint (`DIRECT_URL`). Fails closed if unreachable — never falls over to an empty backup DB.
3. **Stellar Testnet Horizon:** External ledger read/submit/verify endpoint (`https://horizon-testnet.stellar.org`).
4. **Dedicated Reconciliation Worker (`src/worker/run-worker.ts`):** Separate persistent Node.js process that polls `reconciliation_jobs` with `FOR UPDATE SKIP LOCKED` and sweeps expired quotes/reservations.

> **Important:** Do **not** assume a serverless Next.js deployment runs a persistent background worker reliably. Run `src/worker/run-worker.ts` on a dedicated long-lived container/process (or trigger reconciliation via an authenticated external scheduler).

Deployment requirements:

- **HTTPS** everywhere and strict TLS (`sslmode=require`) on Neon connections.
- **Server-only secrets** never prefixed with `NEXT_PUBLIC_`.
- **Migrations** run against `DIRECT_URL` (`npm run db:migrate:deploy`), never concurrently from multiple app instances.
- **Trusted proxy configuration** (`CLAIMLIFT_TRUSTED_PROXY_HOPS`) matching your reverse-proxy/CDN hop count.
- **Health & readiness probes:** `GET /api/v1/health` (liveness) and `GET /api/v1/ready` (checks PostgreSQL `SELECT 1`, cached Horizon probe, and pending worker job count).

_(No public hosting URL is claimed in this repository — confirm your live deployment URL separately.)_

---

## 7. Environment Configuration

For manual configuration only, copy `.env.example` to `.env.local`. Skip this section when using the preview launcher. **Never commit `.env.local` or real secrets.**

### Public Variables (Browser-Safe)

| Variable                                 | Required | Default                               | Description                                              |
| ---------------------------------------- | -------- | ------------------------------------- | -------------------------------------------------------- |
| `NEXT_PUBLIC_STELLAR_NETWORK`            | Yes      | `TESTNET`                             | Must be `TESTNET`; all other values rejected             |
| `NEXT_PUBLIC_STELLAR_NETWORK_PASSPHRASE` | Yes      | `Test SDF Network ; September 2015`   | Must match Stellar Testnet passphrase                    |
| `NEXT_PUBLIC_HORIZON_URL`                | Yes      | `https://horizon-testnet.stellar.org` | Horizon Testnet endpoint                                 |
| `NEXT_PUBLIC_APP_DOMAIN`                 | No       | —                                     | Fallback auth domain if `CLAIMLIFT_AUTH_DOMAIN` is unset |

### Server-Only Variables (Never Prefix with `NEXT_PUBLIC_`)

| Variable                                 | Prod Required           | Default                                       | Description                                                                                     |
| ---------------------------------------- | ----------------------- | --------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| `DATABASE_URL`                           | **Yes**                 | —                                             | Pooled PostgreSQL URL (`-pooler` + `sslmode=require` on Neon)                                   |
| `DIRECT_URL`                             | **Yes** (migrations)    | —                                             | Direct non-pooler URL for Prisma CLI                                                            |
| `CLAIMLIFT_CSRF_SECRET`                  | **Yes** (`>= 32` chars) | Dev fallback in non-prod only                 | HMAC secret for CSRF tokens; **fails closed** in `NODE_ENV=production`                          |
| `CLAIMLIFT_ALLOWED_ORIGINS`              | **Yes**                 | `http://localhost:3000,http://127.0.0.1:3000` | Comma-separated exact origins (wildcards rejected)                                              |
| `CLAIMLIFT_AUTH_DOMAIN`                  | Recommended             | `claimlift.testnet.local`                     | Domain bound into wallet authentication challenges                                              |
| `CLAIMLIFT_TRUSTED_PROXY_HOPS`           | Recommended             | `0` (`0..10`)                                 | Reverse-proxy hops for right-to-left `X-Forwarded-For` parsing (`0` ignores forwarding headers) |
| `CLAIMLIFT_HORIZON_READINESS_TIMEOUT_MS` | No                      | `4000` (`1000..15000`)                        | Bounded timeout for cached `/api/v1/ready` Horizon probe                                        |
| `CLAIMLIFT_MAX_LEDGER_AGE_SECONDS`       | No                      | `120` (`10..3600`)                            | Freshness threshold before quoting and pre-sign rechecks                                        |
| `CLAIMLIFT_SUBMISSION_TIMEOUT_MS`        | No                      | `15000` (`1000..60000`)                       | Timeout before transitioning broadcast to `UNKNOWN`                                             |
| `DATABASE_POOL_LIMIT`                    | No                      | `5` (`1..50`)                                 | Web process Prisma connection pool cap                                                          |
| `WORKER_DATABASE_POOL_LIMIT`             | No                      | `3` (`1..20`)                                 | Worker process Prisma connection pool cap                                                       |
| `DATABASE_POOL_TIMEOUT_SECONDS`          | No                      | `10` (`1..60`)                                | Pool checkout timeout                                                                           |
| `DATABASE_STATEMENT_TIMEOUT_MS`          | No                      | `10000` (`1000..60000`)                       | PostgreSQL statement timeout budget                                                             |
| `DATABASE_LOCK_TIMEOUT_MS`               | No                      | `3000` (`500..15000`)                         | PostgreSQL lock timeout budget                                                                  |
| `DATABASE_PGBOUNCER`                     | No                      | Auto (`true` for `-pooler.`)                  | Explicitly toggle PgBouncer mode                                                                |
| `CLAIMLIFT_WORKER_POLL_INTERVAL_MS`      | No                      | `5000` (`500..300000`)                        | Worker poll cadence                                                                             |
| `CLAIMLIFT_WORKER_BATCH_SIZE`            | No                      | `10` (`1..100`)                               | Max jobs processed per tick                                                                     |
| `CLAIMLIFT_WORKER_MAX_RETRIES`           | No                      | `8` (`1..50`)                                 | Max reconciliation retry attempts                                                               |
| `CLAIMLIFT_WORKER_LOCK_TTL_MS`           | No                      | `30000` (`5000..300000`)                      | Job lock lease duration                                                                         |
| `PROVIDER_SIGNER_SECRET_KEY`             | Route C only            | —                                             | Server-only disposable Testnet `S...` signer key                                                |
| `DEMO_CLAIM_ENABLED`                     | No                      | Fail-closed (`false`)                         | Must be explicitly `true` to enable `POST /api/v1/demo/claim`                                   |
| `DEMO_ASSET_CODE`                        | Demo only               | `CLDEMO`                                      | Asset code for optional Testnet demo faucet                                                     |
| `DEMO_ISSUER_SECRET_KEY`                 | Demo only               | —                                             | Server-only disposable Testnet issuer `S...` key                                                |

See [docs/ENVIRONMENT_VARIABLES.md](docs/ENVIRONMENT_VARIABLES.md) and `.env.teammate.example` for full details.

---

## 8. Developer setup and tests

For the local app, use [Run locally](#run-locally). The following commands are for developers running the test suite in **Bash** with a separate disposable PostgreSQL instance.

### Run Tests Safely (Isolated Test Database Only)

> **CRITICAL:** Destructive DB-backed Vitest suites truncate test tables. **Never** run them against shared Neon `neondb` or `claimlift_dev`. The repository includes `src/db/test-db-guard.ts` (`assertSafeTestDatabaseUrl`) which explicitly rejects `neondb`, `claimlift_dev`, non-`test` database names, and un-opted-in `*.neon.tech` hosts.

**DB-independent unit & security suites (8 files — no PostgreSQL required):**

```bash
npx vitest run \
  tests/xss-and-csp-security.test.ts \
  tests/demo-claim-and-db-isolation.test.ts \
  tests/api-security-hardening.test.ts \
  tests/reconciliation-and-verifier-hardening.test.ts \
  tests/multi-scenario-recovery.test.ts \
  tests/openapi-and-ux-readiness.test.ts \
  tests/security-and-domain.test.ts \
  tests/env.test.ts
```

**Full suite against isolated local `claimlift_test`:**

```bash
# Stop here if the container cannot start.
docker run --name claimlift-tests -e POSTGRES_PASSWORD=postgres -e POSTGRES_DB=claimlift_test -p 127.0.0.1:55434:5432 -d postgres:16-alpine
# Wait for PostgreSQL to accept TCP connections before continuing.
until docker exec claimlift-tests pg_isready -h 127.0.0.1 -U postgres -d claimlift_test; do sleep 1; done
npm run db:generate
DATABASE_URL="postgresql://postgres:postgres@127.0.0.1:55434/claimlift_test" \
DIRECT_URL="postgresql://postgres:postgres@127.0.0.1:55434/claimlift_test" \
npm run db:migrate:deploy

DATABASE_URL="postgresql://postgres:postgres@127.0.0.1:55434/claimlift_test" \
TEST_DATABASE_URL="postgresql://postgres:postgres@127.0.0.1:55434/claimlift_test" \
npm test
```

## 9. Package Scripts

| Command                     | Description                                                                         |
| --------------------------- | ----------------------------------------------------------------------------------- |
| `npm run dev`               | Start Next.js development server (`npx next dev --webpack` in restricted sandboxes) |
| `npm run build`             | Build production bundle (`npx next build --webpack` in restricted sandboxes)        |
| `npm run start`             | Run production Next.js server                                                       |
| `npm run lint`              | Run ESLint across repository                                                        |
| `npm run typecheck`         | Run strict TypeScript check (`tsc --noEmit`)                                        |
| `npm run format`            | Format repository files with Prettier                                               |
| `npm run format:check`      | Check Prettier formatting                                                           |
| `npm run test`              | Run Vitest test suite (`vitest run`)                                                |
| `npm run test:watch`        | Run Vitest in watch mode                                                            |
| `npm run db:generate`       | Generate Prisma Client                                                              |
| `npm run db:migrate`        | Create/apply development migration (`prisma migrate dev`)                           |
| `npm run db:migrate:deploy` | Apply committed migrations (`prisma migrate deploy`)                                |
| `npm run check`             | Run `lint`, `typecheck`, `format:check`, and `test`                                 |

---

## 10. Known Limitations

- **Testnet-Only MVP:** Mainnet (`Public Global Stellar Network ; September 2015`) is rejected across config, inspection, signing, and verification.
- **No Third-Party Security Audit:** This repository has not undergone an independent external security audit and is not certified for Mainnet/production real-value custody.
- **Single Provider Scope:** Supports a single team-controlled disposable Testnet provider rather than a permissionless multi-provider marketplace.
- **CSP Inline Scripts:** `script-src 'unsafe-inline'` is currently retained for Next.js App Router static hydration compatibility (no `unsafe-eval`); per-request nonce-based CSP middleware is recommended for production.
- **Transitive Dependency Advisories:** `npm audit --omit=dev` previously reported 39 transitive advisories (0 critical) under `@stellar/stellar-sdk` → `axios`, `@creit.tech/stellar-wallets-kit` → `@reown/appkit*`/`@hot-wallet/sdk`, and `prisma` → `deepmerge-ts`/`effect`. No non-breaking automated upgrades were available (`npm audit fix --force` introduces breaking major version changes).

---

## 11. Documentation Index

- **Judge & Demo:** [Judge Demo Guide](docs/JUDGE_DEMO_GUIDE.md) · [Hackathon Pitch & Q&A](docs/HACKATHON_PITCH.md) · [Why CLAIMLIFT](docs/WHY_CLAIMLIFT.md) · [Ecosystem Validation](docs/ECOSYSTEM_VALIDATION.md)
- **Security & Evidence:** [Security Model](docs/SECURITY_MODEL.md) · [Prior Testnet E2E Evidence](docs/evidence/2026-12-25-testnet-e2e.md) · [Reproducible Testnet E2E Runbook](docs/testnet-e2e-runbook.md)
- **Architecture & APIs:** [Domain Architecture](docs/domain-architecture.md) · [Recovery Orchestration](docs/recovery-orchestration.md) · [Self-Recovery & Exposure API](docs/SELF_RECOVERY_AND_EXPOSURE_API.md) · [Wallet & Canonical TX](docs/wallet-and-transactions.md) · [Testnet Inspection](docs/testnet-inspection.md) · [OpenAPI 3.1 Spec](docs/openapi.yaml)
- **Database & Operations:** [Database Architecture](docs/DATABASE_ARCHITECTURE.md) · [Neon Deployment](docs/NEON_DEPLOYMENT.md) · [Environment Variables](docs/ENVIRONMENT_VARIABLES.md) · [Operations Runbook](docs/OPERATIONS_RUNBOOK.md) · [Disaster Recovery](docs/DISASTER_RECOVERY.md) · [Mainnet Readiness](docs/MAINNET_READINESS.md) · [Teammate Setup](docs/TEAMMATE_SETUP.md)

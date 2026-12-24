# Recovery Orchestration Architecture

Milestone 5 implements the end-to-end recovery orchestration layer in `src/core/`, thin REST endpoints under `src/app/api/v1/`, and the `/recover` frontend workspace.

## Core Modules (`src/core/`)

| File                                        | Responsibility                                                                                                                                                                                     |
| ------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/core/errors.ts`                        | Typed `CoreOrchestrationError` with HTTP status mapping and retryability flags.                                                                                                                    |
| `src/core/ports/repositories.ts`            | Persistence interfaces for Member 2 (`QuoteRepository`, `AttemptRepository`, `ReceiptRepository`, `IdempotencyStore`, `AttemptLeaseStore`).                                                        |
| `src/core/ports/provider.ts`                | Provider & network interfaces (`ProviderCatalogPort`, `ProviderSignerPort`, `StellarSubmitterPort`).                                                                                               |
| `src/core/idempotency.ts`                   | Deterministic SHA-256 request-body digest, duplicate detection (`409 IDEMPOTENCY_CONFLICT` on mismatched payload), and attempt leasing (`withAttemptLease`).                                       |
| `src/core/quote-service.ts`                 | Quote creation (only for `ELIGIBLE` claims), expiry checks, and exact binding validation (`recipientPublicKey`, `balanceId`, `asset`). Uses `computeQuoteBreakdown` (exact `bigint` stroops math). |
| `src/core/signer/provider-signer.ts`        | Isolated server-side disposable Testnet signer reading `PROVIDER_SIGNER_SECRET_KEY`. Never exposed to the browser.                                                                                 |
| `src/core/dual-sig-coordinator.ts`          | Independently validates recipient-signed XDR against expected body hash, coordinates provider co-signing, verifies hash immutability, and verifies BOTH Ed25519 signatures.                        |
| `src/core/reconciliation.ts`                | Live Horizon Testnet submitter and hash-first reconciliation (`reconcileAttemptByHash`). Verifies ledger envelope XDR before transitioning to `CONFIRMED` and issuing a `RecoveryReceipt`.         |
| `src/core/orchestration.ts`                 | Central coordinator enforcing the domain state machine, idempotency, leasing, pre-broadcast hash persistence, and reconciliation-before-retry.                                                     |
| `src/core/dev-adapters/in-memory-stores.ts` | **DEV ONLY** ephemeral in-memory stores + `createOfflineProviderCatalog()` (returns `null` so no fake offers are emitted).                                                                         |
| `src/core/runtime.ts`                       | Composition root where Member 2 replaces dev adapters with PostgreSQL repositories and live provider inventory.                                                                                    |

## API Endpoints

| Method | Path                              | Purpose                                                        |
| ------ | --------------------------------- | -------------------------------------------------------------- |
| `POST` | `/api/v1/quotes`                  | Inspect live Testnet claim & request recovery quote            |
| `GET`  | `/api/v1/quotes/[id]`             | Retrieve quote details & expiry status                         |
| `POST` | `/api/v1/attempts`                | Accept quote & create attempt idempotently                     |
| `GET`  | `/api/v1/attempts/[id]`           | Retrieve attempt status & transition history                   |
| `POST` | `/api/v1/attempts/[id]/draft`     | Draft canonical 4-op TX & persist `expectedTxHash`             |
| `POST` | `/api/v1/attempts/[id]/sign`      | Verify recipient signature & apply provider co-signature       |
| `POST` | `/api/v1/attempts/[id]/submit`    | Broadcast once (or reconcile if already `SUBMITTED`/`UNKNOWN`) |
| `POST` | `/api/v1/attempts/[id]/reconcile` | Query Horizon by `expectedTxHash` & verify settlement          |
| `POST` | `/api/v1/attempts/[id]/cancel`    | Cancel before signing completes                                |
| `GET`  | `/api/v1/receipts/[hash]`         | Retrieve independently verified receipt                        |

## Safety Invariants

- **Persist hash before broadcast:** `expectedTxHash` is written during `DRAFTED` and again as `SUBMITTED` before calling Horizon.
- **No blind retries:** If submission times out, the attempt transitions to `UNKNOWN`. Calling `submit` or `reconcile` queries by hash instead of rebroadcasting.
- **No false success states:** `CONFIRMED` and `RecoveryReceipt` are only produced after fetching the ledger transaction and independently verifying `envelope_xdr` against quote terms.
- **Zero fake provider offers:** Without a connected `ProviderCatalogPort`, `POST /api/v1/quotes` honestly returns `503 PROVIDER_UNAVAILABLE`.

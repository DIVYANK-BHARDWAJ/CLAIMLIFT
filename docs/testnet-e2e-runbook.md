# CLAIMLIFT 2.0 — Reproducible Stellar Testnet E2E Procedure

> **Status:** `TESTNET-ONLY` | `NOT MAINNET` | `NOT REAL-VALUE`
>
> Never use Mainnet accounts, real-value assets, or production secret keys. Never print or commit `S...` secret keys.

This runbook documents the exact, verified end-to-end procedure for executing a new reproducible recovery on **Stellar Testnet** using the existing CLAIMLIFT 2.0 architecture.

## Architecture Components Used

| Stage                                      | Module / Script                                           |
| ------------------------------------------ | --------------------------------------------------------- |
| Claimable-balance fixture                  | `scripts/create-testnet-claimable-balance.ts`             |
| Provider registration & ledger validation  | `scripts/seed-testnet-provider.ts`                        |
| Server-side provider signer (Testnet-only) | `src/core/signer/provider-signer.ts`                      |
| Quote creation & atomic XLM reservation    | `src/core/quote-service.ts`, `src/db/provider-catalog.ts` |
| Recovery orchestration & lifecycle         | `src/core/orchestration.ts`, `src/core/runtime.ts`        |
| Dual-signature coordination                | `src/core/dual-sig-coordinator.ts`                        |
| Pre-sign ledger & DB recheck               | `src/core/pre-sign-recheck.ts`                            |
| Independent receipt verifier               | `src/stellar/receipt-verifier.ts`, `POST /api/v1/verify`  |

---

## Step-by-Step Procedure

### 1. Generate a Disposable Testnet Provider Keypair

Generate a fresh **Testnet-only** Ed25519 keypair locally (do not commit or paste the secret key into chat or logs):

```bash
node -e 'const { Keypair } = require("@stellar/stellar-sdk"); const kp = Keypair.random(); console.log("PUBLIC:", kp.publicKey()); console.log("SECRET:", kp.secret());'
```

Store `PROVIDER_SIGNER_SECRET_KEY=S...` in your local `.env.local` file (which is gitignored).

### 2. Fund the Provider Account on Stellar Testnet

Fund the disposable provider public key using Friendbot (Testnet only):

```bash
curl "https://friendbot.stellar.org?addr=<PROVIDER_PUBLIC_KEY>"
```

Verify minimum balance requirements:

- Friendbot funds `10,000 XLM` (`100,000,000,000` stroops).
- Base reserve is `0.5 XLM` per entry: `2 + subentry_count + num_sponsoring - num_sponsored`.
- Each trustline adds `0.5 XLM` reserve; the seed script also deducts native `selling_liabilities`.
- Default seeded inventory is `50 XLM` (`500,000,000` stroops), comfortably above the `0.55 XLM` (`5,500,000` stroops) per-recovery funding requirement.

### 3. Prepare the Issuer Account

`scripts/create-testnet-claimable-balance.ts` automatically creates and Friendbot-funds disposable **issuer** and **sponsor** Testnet accounts, establishes the sponsor trustline, mints the issued asset, and creates an unconditional claimable balance payable to your recipient public key.

### 4. Prepare the Recipient Account

Requirements for the recipient account on Stellar Testnet:

- Exists on Testnet (funded via Friendbot with low spendable XLM so the trustline reserve delta blocks ordinary claiming — typically `1.0` to `1.4 XLM` total with `0` subentries).
- Does **not** already hold a trustline for the target issued asset.
- Controlled by a Testnet wallet (e.g., Freighter / Varial via `@creit.tech/stellar-wallets-kit`) for browser signing.

### 5. Create the Claimable Balance

Run the fixture script with the recipient's `G...` public key:

```bash
CLAIMLIFT_RECIPIENT_PUBLIC_KEY=<RECIPIENT_G_PUBLIC_KEY> \
CLAIMLIFT_FIXTURE_ASSET_CODE=TLIFT \
CLAIMLIFT_FIXTURE_AMOUNT=100.0000000 \
npx tsx scripts/create-testnet-claimable-balance.ts
```

Record the JSON output:

- `issuerPublicKey`
- `assetCode`
- `balanceId`
- `txHash` and `ledger`

### 6. Register the Provider & Validate On-Ledger Inventory

Run the idempotent seed script against `claimlift_dev`:

```bash
DATABASE_URL="postgresql://postgres:postgres@localhost:5432/claimlift_dev?schema=public" \
PROVIDER_SIGNER_SECRET_KEY="<PROVIDER_S_SECRET_KEY>" \
CLAIMLIFT_SUPPORTED_ASSET_CODE="TLIFT" \
CLAIMLIFT_SUPPORTED_ASSET_ISSUER="<ISSUER_G_PUBLIC_KEY>" \
CLAIMLIFT_INITIAL_INVENTORY_STROOPS="500000000" \
CLAIMLIFT_AUTO_CREATE_TRUSTLINE="true" \
npx tsx scripts/seed-testnet-provider.ts
```

What the script enforces:

- Rejects any network other than `TESTNET`.
- Rejects missing/unfunded provider accounts on Testnet.
- Computes actual on-ledger spendable XLM after minimum reserves and native `selling_liabilities`.
- Rejects inventory configurations exceeding spendable XLM (including `existing available + reserved`).
- Merges new supported assets with existing entries without duplicates or overwriting prior assets.
- Verifies the required trustline exists and is authorized (if `CLAIMLIFT_AUTO_CREATE_TRUSTLINE=true`, creates the trustline first and then re-reads Horizon so the new `0.5 XLM` reserve and tx fee are deducted before validating).
- Optional: set `CLAIMLIFT_REQUIRED_ASSET_BALANCE_STROOPS` to enforce a minimum free asset balance.
- Wraps provider and inventory writes inside a single PostgreSQL transaction (rolls back on any failure).

Restart the Next.js server after updating `.env.local` so `PROVIDER_SIGNER_SECRET_KEY` is loaded into the server process.

### 7. Inspect Claim & Generate Recovery Quote

1. Inspect the recipient account:
   - UI: `http://localhost:3000/inspect`
   - API: `GET /api/v1/claims?accountId=<RECIPIENT_G_PUBLIC_KEY>`
2. Confirm:
   - `providerConnected: true`
   - Claim disposition is `ELIGIBLE` and `providerFundedRoutePermitted: true`.
3. Connect and authenticate the recipient wallet on `http://localhost:3000/recover` (challenge/verify flow creates an authenticated Testnet session with CSRF token).
4. Request a quote (`POST /api/v1/quotes`). The backend atomically persists the quote and reserves `5,500,000` stroops (`0.55 XLM`) from `provider_inventories`.

### 8. Accept Quote, Draft Transaction & Recipient Signing

1. Accept the quote with an idempotency key (`POST /api/v1/attempts`).
2. Draft the canonical 4-operation transaction (`POST /api/v1/attempts/:id/draft`). The backend persists `expectedTxHash` before signing.
3. Verify the four operations in exact order before wallet approval:
   - Op 1: `PAYMENT_XLM_TO_RECIPIENT` (`5500000` stroops XLM from provider to recipient)
   - Op 2: `CHANGE_TRUST` (recipient creates trustline for exact `code:issuer`)
   - Op 3: `CLAIM_CLAIMABLE_BALANCE` (recipient claims exact `balanceId`)
   - Op 4: `PAYMENT_ASSET_TO_PROVIDER` (`1100000` stroops issued asset from recipient to provider)
4. Approve and sign in the connected Testnet wallet.

### 9. Provider Co-Signing (`POST /api/v1/attempts/:id/sign`)

Before the server-side provider signer adds its signature, the backend enforces:

- `verifyPreSignConditions()`: re-reads fresh Horizon Testnet ledger, verifies quote is unexpired and `ACCEPTED`, claim is still unclaimed, trustline still absent, provider & inventory reservation remain `ACTIVE`/`RESERVED`.
- `coordinateProviderCoSign()`: verifies recipient signature, confirms transaction body hash equals `expectedTxHash`, signs with `PROVIDER_SIGNER_SECRET_KEY`, and re-verifies **both** signatures with unchanged hash.

### 10. Transaction Submission & Hash-First Reconciliation

1. Submit the dual-signed XDR once via `POST /api/v1/attempts/:id/submit`.
2. If submission times out, the attempt transitions to `UNKNOWN` and enqueues a durable `ReconciliationJob` keyed to `expectedTxHash` (never blindly resubmits).
3. Run the worker (`npx tsx src/worker/run-worker.ts`) or call `POST /api/v1/attempts/:id/reconcile` to reconcile by transaction hash.

### 11. Independent Ledger Verification

Verify the confirmed transaction directly against Horizon Testnet (independent of database rows):

```bash
curl -sS -X POST -H "Content-Type: application/json" \
  -d '{"txHash":"<TX_HASH>"}' \
  http://localhost:3000/api/v1/verify
```

Or open the public receipt page:

```text
http://localhost:3000/receipts/<TX_HASH>
```

Expected result:

- `status: "VERIFIED"`
- `network: "TESTNET"`
- All 4 `operationChecks` have `matched: true`.
- `InventoryReservation` transitions to `CONSUMED` and `Attempt` transitions to `CONFIRMED`.

---

## Previously Verified Testnet Reference

- **Tx Hash:** `ff3637c04167ad408c31ed9fa059456012eb8a0928327a761c81eccb73fc5dfb`
- **Ledger Sequence:** `6441147`
- **Status:** `VERIFIED` (re-verified live against `POST /api/v1/verify`)
- **Explorer:** https://stellar.expert/explorer/testnet/tx/ff3637c04167ad408c31ed9fa059456012eb8a0928327a761c81eccb73fc5dfb

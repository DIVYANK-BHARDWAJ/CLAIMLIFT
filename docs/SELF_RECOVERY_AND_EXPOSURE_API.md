# CLAIMLIFT 2.0 — Self-Recovery (Routes A/B) & Exposure API Contract

## 1. Claim Discovery (`GET /api/v1/claims` & `POST /api/v1/claims/inspect`)
- Accepts optional `cursor` (Horizon `paging_token`) and `limit` (`1..100`, default `25`).
- Returns `pagination: { limit, nextCursor, hasMore }` and `claims[].recommendedRoute`:
  - `DIRECT_CLAIM` (Route A)
  - `SELF_FUNDED_TRUSTLINE_AND_CLAIM` (Route B)
  - `PROVIDER_FUNDED_XLM` (Route C)
  - `UNSUPPORTED_OR_BLOCKED` (Route D)

## 2. Route A & B Draft (`POST /api/v1/claims/self-recovery-draft`)
- **Auth:** `requireRecipientAuth` + origin + CSRF + rate limit.
- **Request:** `{ "balanceId": "0000...", "idempotencyKey": "optional-key" }`
- **Response (`201` / `200` idempotent):**
  ```json
  {
    "attemptId": "att_...",
    "status": "DRAFTED",
    "route": "DIRECT_CLAIM",
    "xdr": "...",
    "txHashHex": "...",
    "feeStroops": "100",
    "operations": [...]
  }
  ```

## 3. Route A & B Durable Submission (`POST /api/v1/claims/self-recovery-submit`)
- **Auth:** `requireRecipientAuth` + origin + CSRF + rate limit.
- **Request:** `{ "attemptId": "att_...", "balanceId": "0000...", "signedTxXdr": "..." }`
- **Responses:**
  - `200 CONFIRMED`: Verified on-ledger receipt (`providerCompensationStroops: "0"`, `providerFundingStroops: "0"`, `feeChargedStroops`, `explorerUrl`).
  - `202 UNKNOWN`: Horizon timed out or not yet indexed; `ReconciliationJob` is queued and `Attempt` is persisted as `UNKNOWN`. **Do not resubmit** — poll `GET /api/v1/attempts/{id}` or `GET /api/v1/receipts/{txHash}`.
  - `409`: Transaction rejected on-ledger, body tampered (`TX_BODY_MISMATCH`), or already claimed.

## 4. Atomic Per-Asset Exposure & Daily Caps
Inside `reserveForQuote`, `ProviderAssetSupport` atomically enforces:
- `dailyWindowStartAt` UTC day reset (`date_trunc('day', NOW() AT TIME ZONE 'UTC')`)
- `dailyFundedStroops + xlmFunding <= dailyFundingCapStroops`
- `activeExposureStroops + xlmFunding <= maxExposureStroops`
- `xlmFunding <= maxSingleFundingStroops`
Release decrements both `activeExposureStroops` and `dailyFundedStroops`; confirmed consumption decrements `activeExposureStroops` while preserving `dailyFundedStroops`. `UNKNOWN` attempts retain `RESERVED` exposure until reconciled.

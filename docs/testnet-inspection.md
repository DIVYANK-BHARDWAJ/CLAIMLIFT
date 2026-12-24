# Stellar Testnet Read Adapter & Inspection Architecture

Milestone 3 adds a strictly **read-only** Stellar Testnet adapter in `src/stellar/`, thin inspection API routes under `src/app/api/v1/claims/`, and the live `/inspect` UI. No private keys, wallet signing, or provider transactions are introduced in this milestone.

## Module Layout

| File                            | Responsibility                                                                                                                                                                                        |
| ------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/stellar/errors.ts`         | Typed `StellarAdapterError` with retryability and optional HTTP status code.                                                                                                                          |
| `src/stellar/network.ts`        | `resolveTestnetConfig()` enforcing Testnet-only network ID, passphrase, HTTPS, and rejecting Mainnet hosts (`horizon.stellar.org`, `horizon-live.stellar.org`, or any hostname containing `mainnet`). |
| `src/stellar/horizon-client.ts` | Thin `@stellar/stellar-sdk` `Horizon.Server` wrapper with timeout enforcement, passphrase verification against `server.root()`, and typed error mapping.                                              |
| `src/stellar/normalizers.ts`    | Pure normalizers converting Horizon records into `ClaimSnapshot` and `NormalizedAccountSummary` using exact string/`BigInt` stroops conversion (zero floating-point math).                            |
| `src/stellar/read-adapter.ts`   | `inspectAccountClaims()` and `inspectSingleClaim()` orchestrating parallel Horizon reads, asset metadata deduplication, freshness checks, and `evaluateRecoveryEligibility()`.                        |

## Inspection Flow

```text
User (/inspect)
  -> POST /api/v1/claims/inspect { accountId, balanceId? }
     (or GET /api/v1/claims?accountId=...)
  -> Validate Ed25519 public key (StrKey.isValidEd25519PublicKey)
  -> Verify Testnet config + Horizon root() network passphrase
  -> Parallel reads: latest ledger, account (404 -> exists: false), claimable balances
  -> Deduplicated asset metadata lookups (failure -> issuerAuthStatus: "UNKNOWN")
  -> Normalize into pure domain ClaimSnapshot (NO SDK objects leak into src/domain/)
  -> Run evaluateRecoveryEligibility(snapshot)
  -> Return typed AccountInspectionResponse
```

## API Endpoints

### `GET /api/v1/claims?accountId=<G...>`

Lists and evaluates all discoverable claimable balances (up to 20) for the given Testnet public key.

### `POST /api/v1/claims/inspect`

Request body (strictly validated; unknown fields rejected with `400 UNKNOWN_FIELD`):

```json
{
  "accountId": "G...",
  "balanceId": "optional-hex-balance-id"
}
```

When `balanceId` is provided, inspects that single claimable balance; otherwise inspects the account and all discoverable pending claimable balances.

### Error Mapping

| Error Code                                                                                                             | HTTP Status | Meaning                                                        |
| ---------------------------------------------------------------------------------------------------------------------- | ----------- | -------------------------------------------------------------- |
| `MISSING_ACCOUNT_ID` / `INVALID_PUBLIC_KEY` / `INVALID_BALANCE_ID` / `INVALID_JSON` / `INVALID_BODY` / `UNKNOWN_FIELD` | `400`       | Malformed or invalid request input                             |
| `UNSUPPORTED_NETWORK`                                                                                                  | `400`       | Non-Testnet network, Mainnet host, or unexpected passphrase    |
| `CLAIM_NOT_FOUND` / `ACCOUNT_NOT_FOUND`                                                                                | `404`       | Requested ledger entry does not exist                          |
| `HORIZON_TIMEOUT`                                                                                                      | `504`       | Horizon request exceeded configured timeout (retryable)        |
| `HORIZON_ERROR` / `INVALID_HORIZON_RESPONSE`                                                                           | `503`       | Upstream Horizon unavailable or malformed response (retryable) |

## Integrity & Safety Boundaries

- **No fake provider offers:** Because live provider infrastructure belongs to Member 2 (Milestone 5+), `NO_LIVE_PROVIDER_SNAPSHOT` sets `provider.available = false`. Missing-trustline claims needing XLM funding honestly return `UNAVAILABLE_PROVIDER_OFFLINE` rather than showing synthetic quotes.
- **No floating-point rounding:** `decimalToStroops()` and `stroopsToDecimal()` operate strictly on decimal strings and `BigInt`.
- **Fail closed:** Missing asset metadata marks `ledgerDataComplete = false` (`UNAVAILABLE_LEDGER_DATA_INCOMPLETE`), stale ledgers return `UNAVAILABLE_LEDGER_DATA_STALE`, and complex/nested claimant predicates are treated conservatively as unsatisfied.
- **Read-only scope:** Inspecting an account never implies recovery availability or settlement proof.

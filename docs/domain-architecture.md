# Domain Architecture & Recovery Rules Reference

`src/domain/` is a strictly pure TypeScript package with **zero** dependencies on Next.js, React, the Stellar SDK, databases, network I/O, or AI/LLMs.

## Module Layout

| Directory                   | Responsibility                                                                                                                                                                               |
| --------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/domain/types/`         | Strongly typed domain models (`ClaimSnapshot`, `EligibilityResult`, `RecoveryReasonCode`, `RecoveryQuote`, `RecoveryAttempt`, `AttemptStatus`, `RecoveryReceipt`) and `REASON_CODE_CATALOG`. |
| `src/domain/errors/`        | Typed `DomainError` with `DomainErrorCode`, `retryable` flag, and structured details.                                                                                                        |
| `src/domain/pricing/`       | Exact `bigint` stroops math (`1 unit = 10,000,000 stroops`) and `computeQuoteBreakdown`. Always tags `fundingMechanism` as `OUTRIGHT_XLM_TRANSFER`.                                          |
| `src/domain/validation/`    | Structural input validation (`validateClaimSnapshotInput`) rejecting malformed keys, balance IDs, ledger sequences, or non-integer amounts.                                                  |
| `src/domain/engine/`        | Deterministic rule pipeline (`evaluateRecoveryEligibility`) split into 5 pure, ordered rule functions.                                                                                       |
| `src/domain/state-machine/` | Attempt lifecycle (`ALLOWED_ATTEMPT_TRANSITIONS`, `transitionRecoveryAttempt`, `assertValidAttemptTransition`, `mustReconcileBeforeRetry`).                                                  |

## Deterministic Evaluation Pipeline

`evaluateRecoveryEligibility(snapshot, options)` runs structural validation first, then evaluates five ordered pure rules. The first non-null outcome wins and short-circuits:

1. **Network & Data Trustworthiness** (`evaluateNetworkAndDataRule`)
   - Network ≠ `"TESTNET"` or passphrase ≠ Testnet passphrase → `UNSUPPORTED` / `UNSUPPORTED_NETWORK`
   - `ledgerDataComplete === false` → `UNAVAILABLE` / `UNAVAILABLE_LEDGER_DATA_INCOMPLETE`
   - `observation.isFresh === false` → `UNAVAILABLE` / `UNAVAILABLE_LEDGER_DATA_STALE`
2. **Claim Lifecycle & Predicates** (`evaluateClaimLifecycleRule`)
   - `ALREADY_CLAIMED` → `BLOCKED` / `BLOCKED_CLAIM_ALREADY_CLAIMED`
   - `NOT_FOUND` → `BLOCKED` / `BLOCKED_CLAIM_NOT_FOUND`
   - `!claimant.isRecipientListed` → `BLOCKED` / `BLOCKED_RECIPIENT_NOT_CLAIMANT`
   - `claimWindow.isExpired` → `BLOCKED` / `BLOCKED_CLAIM_EXPIRED`
   - `claimWindow.isNotYetValid` → `BLOCKED` / `BLOCKED_CLAIM_NOT_YET_VALID`
   - `!claimant.predicateSatisfied` → `BLOCKED` / `BLOCKED_PREDICATE_NOT_SATISFIED`
3. **Asset Controls & Issuer Authorization** (`evaluateAssetAndIssuerRule`)
   - Non-empty `unsupportedControlFlags` → `UNSUPPORTED` / `UNSUPPORTED_ASSET_CONTROLS`
   - `issuerAuthStatus === "UNKNOWN"` → `UNAVAILABLE` / `UNAVAILABLE_ISSUER_AUTH_UNKNOWN`
   - `issuerAuthStatus === "REQUIRED_ABSENT"` → `BLOCKED` / `BLOCKED_ISSUER_AUTH_REQUIRED`
   - `issuerAuthStatus === "REVOKED"` → `BLOCKED` / `BLOCKED_ISSUER_AUTH_REVOKED`
4. **Recipient Account & Self-Funded Check** (`evaluateRecipientAccountRule`)
   - `!recipientAccount.exists` → `BLOCKED` / `BLOCKED_ACCOUNT_NOT_CREATED`
   - Has trustline & `spendableXlm >= txFee` → `ORDINARY` / `ORDINARY_READY_TO_CLAIM_DIRECTLY`
   - Has trustline & `spendableXlm < txFee` → `BLOCKED` / `BLOCKED_INSUFFICIENT_XLM_NO_PROVIDER_ROUTE`
   - Missing trustline & `spendableXlm >= reserveDelta + txFee` → `ORDINARY` / `ORDINARY_SELF_FUNDED_TRUSTLINE_AVAILABLE`
5. **Provider Route & Policy Bounds** (`evaluateProviderRouteRule`)
   - `!provider.available` → `UNAVAILABLE` / `UNAVAILABLE_PROVIDER_OFFLINE`
   - `!provider.supportsAsset` → `UNSUPPORTED` / `UNSUPPORTED_ASSET`
   - `!provider.hasSufficientInventory` → `UNAVAILABLE` / `UNAVAILABLE_PROVIDER_INSUFFICIENT_INVENTORY`
   - Amount outside `[minClaimAmountStroops, maxClaimAmountStroops]` → `UNSUPPORTED` / `UNSUPPORTED_CLAIM_AMOUNT_OUT_OF_RANGE`
   - Otherwise → `ELIGIBLE` / `ELIGIBLE_MISSING_TRUSTLINE_PROVIDER_FUNDED` (`providerFundedRoutePermitted: true`)

## Attempt State Machine Reference

| State                 | Allowed Next States                        | Terminal? |
| --------------------- | ------------------------------------------ | --------- |
| `CREATED`             | `ELIGIBILITY_CHECKED`, `REJECTED`          | No        |
| `ELIGIBILITY_CHECKED` | `QUOTED`, `REJECTED`                       | No        |
| `QUOTED`              | `ACCEPTED`, `EXPIRED`, `CANCELLED`         | No        |
| `ACCEPTED`            | `DRAFTED`, `EXPIRED`                       | No        |
| `DRAFTED`             | `RECIPIENT_SIGNED`, `CANCELLED`, `EXPIRED` | No        |
| `RECIPIENT_SIGNED`    | `PROVIDER_SIGNED`, `REJECTED`              | No        |
| `PROVIDER_SIGNED`     | `SUBMITTED`                                | No        |
| `SUBMITTED`           | `CONFIRMED`, `FAILED`, `UNKNOWN`           | No        |
| `UNKNOWN`             | `CONFIRMED`, `FAILED`, `UNKNOWN`           | No        |
| `CONFIRMED`           | _(none)_                                   | Yes       |
| `FAILED`              | _(none)_                                   | Yes       |
| `REJECTED`            | _(none)_                                   | Yes       |
| `EXPIRED`             | _(none)_                                   | Yes       |
| `CANCELLED`           | _(none)_                                   | Yes       |

### Reconciliation Safety Invariant

`mustReconcileBeforeRetry(status)` returns `true` for `SUBMITTED` and `UNKNOWN`. Callers must query the Stellar ledger using `expectedTxHash` and transition via `UNKNOWN -> UNKNOWN | CONFIRMED | FAILED` instead of creating or broadcasting a new transaction.

## Documented Assumptions & Open Protocol Questions

1. **Outright XLM transfer vs. native reserve sponsorship:** The MVP uses `OUTRIGHT_XLM_TRANSFER` (4-operation atomic transaction). Native Stellar reserve sponsorship (`begin_sponsoring_future_reserves` / `end_sponsoring_future_reserves`) is intentionally not implemented or claimed.
2. **Fee-only deficit with existing trustline:** Classified as `BLOCKED_INSUFFICIENT_XLM_NO_PROVIDER_ROUTE` in the MVP because the provider-funded route specifically addresses missing trustline recovery. Confirm with product if fee-only micro-funding is desired in a later release.
3. **Uncreated recipient accounts:** Classified as `BLOCKED_ACCOUNT_NOT_CREATED`. Creating accounts requires a `create_account` operation (1 XLM base reserve minimum) which is outside the MVP 4-op flow.
4. **Dynamic reserve rules:** `trustlineReserveDeltaStroops` and `minimumReserveStroops` are passed into `ClaimSnapshot` rather than hard-coded in the engine, so current ledger parameters always govern eligibility.
5. **Wallet multi-source signing compatibility:** Must be validated with `@creit.tech/stellar-wallets-kit` in Milestone 4 before finalizing the signing UX.
6. **Stale ledger threshold:** The read adapter (Milestone 3) determines `observation.isFresh` using a configurable max-age policy; the pure engine enforces fail-closed semantics without calling `Date.now()`.

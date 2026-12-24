# Milestone 2 — Test Specifications & Scenarios for Member 2 (QA)

This document provides Member 2 with structured unit, negative, boundary, and state-machine test cases to independently validate `src/domain/`.

All test inputs use **synthetic placeholder identifiers** for Testnet only. No network calls, Stellar SDK, or database setup are required.

---

## Valid Baseline `ClaimSnapshot` (Produces `ELIGIBLE`)

```json
{
  "snapshotId": "snap-001",
  "observation": {
    "network": "TESTNET",
    "networkPassphrase": "Test SDF Network ; September 2015",
    "ledgerSequence": 100000,
    "observedAt": "2026-12-24T12:00:00Z",
    "isFresh": true
  },
  "balanceId": "00000000abcdef0123456789abcdef0123456789abcdef0123456789abcdef0123",
  "recipientPublicKey": "GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF",
  "asset": {
    "code": "TLIFT",
    "issuer": "GBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBDV2"
  },
  "amountStroops": "1000000000",
  "claimStatus": "CLAIMABLE",
  "claimWindow": {
    "validFrom": null,
    "validUntil": null,
    "isNotYetValid": false,
    "isExpired": false
  },
  "claimant": {
    "isRecipientListed": true,
    "predicateSatisfied": true,
    "predicateSummary": "unconditional"
  },
  "issuerAuthStatus": "NOT_REQUIRED",
  "assetFlags": {
    "authRequired": false,
    "authRevocable": false,
    "authClawbackEnabled": false,
    "unsupportedControlFlags": []
  },
  "recipientAccount": {
    "exists": true,
    "xlmBalanceStroops": "10000000",
    "minimumReserveStroops": "10000000",
    "spendableXlmStroops": "0",
    "hasRequiredTrustline": false,
    "estimatedTxFeeStroops": "400",
    "trustlineReserveDeltaStroops": "5000000"
  },
  "provider": {
    "available": true,
    "providerId": "testnet-provider-1",
    "supportsAsset": true,
    "hasSufficientInventory": true,
    "minClaimAmountStroops": "10000000",
    "maxClaimAmountStroops": "100000000000",
    "xlmFundingStroops": "5500000",
    "quotePolicyVersion": "claimlift-policy-v2.0.0"
  },
  "ledgerDataComplete": true
}
```

**Expected Output:**

- `disposition`: `"ELIGIBLE"`
- `reasonCode`: `"ELIGIBLE_MISSING_TRUSTLINE_PROVIDER_FUNDED"`
- `providerFundedRoutePermitted`: `true`
- `availableMethods`: `["PROVIDER_FUNDED_XLM", "SELF_FUNDED_DIRECT"]`
- `estimatedRequiredXlmStroops`: `"5000400"`

---

## Eligibility Engine Test Matrix

Start from the baseline snapshot above and apply one mutation per case:

| ID   | Mutation                                                                           | Expected Disposition | Expected Reason Code                          | Provider Permitted? |
| ---- | ---------------------------------------------------------------------------------- | -------------------- | --------------------------------------------- | ------------------- |
| E-01 | Baseline (no mutation)                                                             | `ELIGIBLE`           | `ELIGIBLE_MISSING_TRUSTLINE_PROVIDER_FUNDED`  | `true`              |
| E-02 | `observation.network = "PUBLIC"`                                                   | `UNSUPPORTED`        | `UNSUPPORTED_NETWORK`                         | `false`             |
| E-03 | `observation.networkPassphrase = "Public Global Stellar Network ; September 2015"` | `UNSUPPORTED`        | `UNSUPPORTED_NETWORK`                         | `false`             |
| E-04 | `ledgerDataComplete = false`, `unavailableSources = ["claimable_balance"]`         | `UNAVAILABLE`        | `UNAVAILABLE_LEDGER_DATA_INCOMPLETE`          | `false`             |
| E-05 | `observation.isFresh = false`                                                      | `UNAVAILABLE`        | `UNAVAILABLE_LEDGER_DATA_STALE`               | `false`             |
| E-06 | `claimStatus = "ALREADY_CLAIMED"`                                                  | `BLOCKED`            | `BLOCKED_CLAIM_ALREADY_CLAIMED`               | `false`             |
| E-07 | `claimStatus = "NOT_FOUND"`                                                        | `BLOCKED`            | `BLOCKED_CLAIM_NOT_FOUND`                     | `false`             |
| E-08 | `claimant.isRecipientListed = false`                                               | `BLOCKED`            | `BLOCKED_RECIPIENT_NOT_CLAIMANT`              | `false`             |
| E-09 | `claimWindow.isExpired = true`                                                     | `BLOCKED`            | `BLOCKED_CLAIM_EXPIRED`                       | `false`             |
| E-10 | `claimWindow.isNotYetValid = true`                                                 | `BLOCKED`            | `BLOCKED_CLAIM_NOT_YET_VALID`                 | `false`             |
| E-11 | `claimant.predicateSatisfied = false`                                              | `BLOCKED`            | `BLOCKED_PREDICATE_NOT_SATISFIED`             | `false`             |
| E-12 | `assetFlags.unsupportedControlFlags = ["CUSTOM_RESTRICTED_FLAG"]`                  | `UNSUPPORTED`        | `UNSUPPORTED_ASSET_CONTROLS`                  | `false`             |
| E-13 | `issuerAuthStatus = "UNKNOWN"`                                                     | `UNAVAILABLE`        | `UNAVAILABLE_ISSUER_AUTH_UNKNOWN`             | `false`             |
| E-14 | `issuerAuthStatus = "REQUIRED_ABSENT"`                                             | `BLOCKED`            | `BLOCKED_ISSUER_AUTH_REQUIRED`                | `false`             |
| E-15 | `issuerAuthStatus = "REVOKED"`                                                     | `BLOCKED`            | `BLOCKED_ISSUER_AUTH_REVOKED`                 | `false`             |
| E-16 | `recipientAccount.exists = false`                                                  | `BLOCKED`            | `BLOCKED_ACCOUNT_NOT_CREATED`                 | `false`             |
| E-17 | `hasRequiredTrustline = true`, `spendableXlmStroops = "400"`                       | `ORDINARY`           | `ORDINARY_READY_TO_CLAIM_DIRECTLY`            | `false`             |
| E-18 | `hasRequiredTrustline = true`, `spendableXlmStroops = "399"`                       | `BLOCKED`            | `BLOCKED_INSUFFICIENT_XLM_NO_PROVIDER_ROUTE`  | `false`             |
| E-19 | `hasRequiredTrustline = false`, `spendableXlmStroops = "5000400"`                  | `ORDINARY`           | `ORDINARY_SELF_FUNDED_TRUSTLINE_AVAILABLE`    | `false`             |
| E-20 | `hasRequiredTrustline = false`, `spendableXlmStroops = "5000399"`                  | `ELIGIBLE`           | `ELIGIBLE_MISSING_TRUSTLINE_PROVIDER_FUNDED`  | `true`              |
| E-21 | `provider.available = false`                                                       | `UNAVAILABLE`        | `UNAVAILABLE_PROVIDER_OFFLINE`                | `false`             |
| E-22 | `provider.supportsAsset = false`                                                   | `UNSUPPORTED`        | `UNSUPPORTED_ASSET`                           | `false`             |
| E-23 | `provider.hasSufficientInventory = false`                                          | `UNAVAILABLE`        | `UNAVAILABLE_PROVIDER_INSUFFICIENT_INVENTORY` | `false`             |
| E-24 | `amountStroops = "9999999"` (below min `10000000`)                                 | `UNSUPPORTED`        | `UNSUPPORTED_CLAIM_AMOUNT_OUT_OF_RANGE`       | `false`             |
| E-25 | `amountStroops = "100000000001"` (above max `100000000000`)                        | `UNSUPPORTED`        | `UNSUPPORTED_CLAIM_AMOUNT_OUT_OF_RANGE`       | `false`             |
| E-26 | `amountStroops = "10000000"` (exact min bound)                                     | `ELIGIBLE`           | `ELIGIBLE_MISSING_TRUSTLINE_PROVIDER_FUNDED`  | `true`              |
| E-27 | Determinism: call engine twice with identical snapshot                             | Deep-equal results   | Identical                                     | Identical           |

---

## Invalid Input Examples (Must Throw `DomainError`)

| ID   | Invalid Input                               | Expected `DomainError.code` |
| ---- | ------------------------------------------- | --------------------------- |
| V-01 | `recipientPublicKey = "not-a-key"`          | `INVALID_INPUT`             |
| V-02 | `asset.issuer = "S..."` (secret key prefix) | `INVALID_INPUT`             |
| V-03 | `balanceId = "xyz"`                         | `INVALID_INPUT`             |
| V-04 | `observation.ledgerSequence = -1` or `1.5`  | `INVALID_INPUT`             |
| V-05 | `amountStroops = "0"`                       | `INVALID_AMOUNT`            |
| V-06 | `amountStroops = "100.5"` (decimal)         | `INVALID_AMOUNT`            |
| V-07 | `amountStroops = "-100"` (negative)         | `INVALID_AMOUNT`            |
| V-08 | `snapshotId = "   "`                        | `INVALID_INPUT`             |

---

## Pricing Math Tests (`computeQuoteBreakdown`)

| ID   | Scenario                                                                                                                                                                        | Expected Result                                                                                                                             |
| ---- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| P-01 | Baseline PRD example: `100 TLIFT` (`1000000000`), `0.55 XLM` (`5500000`), `0.11 TLIFT` (`1100000`) comp, `0` platform fee, `400` tx fee, `0` spendable, `5000000` reserve delta | `fundingMechanism: "OUTRIGHT_XLM_TRANSFER"`, `expectedNetAssetAmountStroops: "998900000"`, `expectedRemainingSpendableXlmStroops: "499600"` |
| P-02 | Provider comp + platform fee >= gross claim                                                                                                                                     | Throws `DomainError("AMOUNT_OUT_OF_RANGE")`                                                                                                 |
| P-03 | Current spendable + XLM funding < reserve delta + network fee                                                                                                                   | Throws `DomainError("AMOUNT_OUT_OF_RANGE")`                                                                                                 |
| P-04 | Non-integer stroops string                                                                                                                                                      | Throws `DomainError("INVALID_AMOUNT")`                                                                                                      |

---

## State Machine Tests (`src/domain/state-machine/`)

| ID   | Test Case                                                                                                                                           | Expected Result                                                                          |
| ---- | --------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| S-01 | Full happy path: `CREATED -> ELIGIBILITY_CHECKED -> QUOTED -> ACCEPTED -> DRAFTED -> RECIPIENT_SIGNED -> PROVIDER_SIGNED -> SUBMITTED -> CONFIRMED` | Succeeds; `history.length === 8`; original attempt object is unmutated                   |
| S-02 | Timeout & reconciliation: `SUBMITTED -> UNKNOWN -> UNKNOWN -> CONFIRMED`                                                                            | Succeeds; `reconciliationAttempts === 2`; `mustReconcileBeforeRetry("UNKNOWN") === true` |
| S-03 | Timeout & failure: `SUBMITTED -> UNKNOWN -> FAILED`                                                                                                 | Succeeds; `FAILED` is terminal                                                           |
| S-04 | Invalid skip: `CREATED -> QUOTED`                                                                                                                   | Throws `DomainError("INVALID_TRANSITION")`                                               |
| S-05 | Invalid backward move: `SIGNED -> DRAFTED`                                                                                                          | Throws `DomainError("INVALID_TRANSITION")`                                               |
| S-06 | Terminal lock: any transition from `CONFIRMED`, `FAILED`, `REJECTED`, `EXPIRED`, `CANCELLED`                                                        | Throws `DomainError("TERMINAL_STATE_LOCKED")`                                            |
| S-07 | Blank transition `reason`                                                                                                                           | Throws `DomainError("INVALID_INPUT")`                                                    |
| S-08 | `CANCELLED` allowed from `QUOTED` and `DRAFTED`, rejected from `RECIPIENT_SIGNED`                                                                   | Matches `ALLOWED_ATTEMPT_TRANSITIONS`                                                    |

---

## Acceptance Criteria Checklist for Member 2

- [ ] Zero imports from `next`, `react`, `@stellar/stellar-sdk`, or database drivers anywhere under `src/domain/`.
- [ ] All 5 dispositions (`ELIGIBLE`, `ORDINARY`, `BLOCKED`, `UNSUPPORTED`, `UNAVAILABLE`) are covered and mutually exclusive.
- [ ] Every `BLOCKED`, `UNSUPPORTED`, and `UNAVAILABLE` outcome sets `providerFundedRoutePermitted: false` and `availableMethods: []`.
- [ ] No floating-point arithmetic is used in stroops calculations.
- [ ] All terminal states reject outgoing transitions with `TERMINAL_STATE_LOCKED`.
- [ ] `UNKNOWN` supports reconciliation without blindly creating or resubmitting a transaction.

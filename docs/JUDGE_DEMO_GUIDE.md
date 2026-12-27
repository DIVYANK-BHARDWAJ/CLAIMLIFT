# CLAIMLIFT 2.0 — Judge Demo Guide

> **Network Scope:** Strictly **Stellar Testnet** (`Test SDF Network ; September 2015`).
>
> Judges do **not** need our `.env.local`, database credentials, or private keys to verify Scenario A or run the automated test scenarios.

---

## Scenario A — Verified Live Testnet Recovery (Ledger-Backed Evidence)

**Evidence Type:** **Live Stellar Testnet** (independently re-verified via `POST /api/v1/verify` on `2026-12-27T07:23:24Z`).

| Field                            | Verified Value                                                                                                        |
| -------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| **Transaction Hash**             | `a813439a652495f45ece8c182f5005a6cbdda952d41dc856f1b4046339a82522`                                                    |
| **Ledger Sequence**              | `#6466397` (closed `2026-12-27T07:14:05Z`)                                                                            |
| **Explorer Link**                | https://stellar.expert/explorer/testnet/tx/a813439a652495f45ece8c182f5005a6cbdda952d41dc856f1b4046339a82522           |
| **Recipient**                    | `GDBPI2642P7S7XIXHMYJGP2DKTETNZL4F745ND45TPD34F5REFZAOQJH`                                                            |
| **Provider**                     | `GCP5WFBIBJRHZZGBPGT7OBVDVYYSSZONDHY52QD7KX7HXP5IM7YXMH45`                                                            |
| **Claimable Balance ID**         | `000000008c252d335b13953bf8f48c5355df750c4f234b9699cd02652cd6daa385b124e5`                                            |
| **Asset / Issuer**               | `TLIFT` / `GBH2QSM4VN4GSP6U4G7NAUHYCAEQKFS2PIWLP5VBTYH4DHHLCAF7B3XX`                                                  |
| **Pre-Recovery Recipient State** | `1.2000000 XLM` total, `1.0000000 XLM` reserve, **`0.2000000 XLM` spendable** (blocked for `0.5 XLM` trustline delta) |
| **Pre-Recovery Diagnosis**       | `ELIGIBLE` / `ELIGIBLE_MISSING_TRUSTLINE_PROVIDER_FUNDED`                                                             |
| **Gross Claimed**                | `100.0000000 TLIFT` (`1000000000` stroops)                                                                            |
| **Provider XLM Funding**         | `0.5500000 XLM` (`5500000` stroops — outright transfer)                                                               |
| **Provider Compensation**        | `0.1100000 TLIFT` (`1100000` stroops)                                                                                 |
| **Recipient Net Amount**         | `99.8900000 TLIFT` (`998900000` stroops)                                                                              |
| **Network Fee Charged**          | `0.0000400 XLM` (`400` stroops)                                                                                       |
| **DB Receipt Record**            | `rcpt_2ac70116-cc14-409e-bfaf-2a8d25974e74` (`VERIFIED`)                                                              |
| **DB Attempt Record**            | `att_b8d8d242-c7f2-49f8-876a-647fd83bc9e3` (`CONFIRMED`)                                                              |
| **DB Reservation**               | `res_bafa81dc-4598-483f-a681-f69872ef2d83` (`CONSUMED`, `5500000` stroops)                                            |
| **Provider Inventory After**     | `494500000` stroops available (`49.45 XLM`), `0` reserved                                                             |

### Verified Four Operations

1. `PAYMENT_XLM_TO_RECIPIENT` — `GCP5W...MH45` → `GDBPI...OQJH`: `5500000` stroops XLM (`matched: true`)
2. `CHANGE_TRUST` — `GDBPI...OQJH`: `TLIFT:GBH2QSM4VN4GSP6U4G7NAUHYCAEQKFS2PIWLP5VBTYH4DHHLCAF7B3XX` (`matched: true`)
3. `CLAIM_CLAIMABLE_BALANCE` — `GDBPI...OQJH`: `000000008c252d335b13953bf8f48c5355df750c4f234b9699cd02652cd6daa385b124e5` (`matched: true`)
4. `PAYMENT_ASSET_TO_PROVIDER` — `GDBPI...OQJH` → `GCP5W...MH45`: `1100000` stroops `TLIFT` (`matched: true`)

### How a Judge Independently Verifies Scenario A

With the local app running (`npx next dev --webpack`):

```bash
curl -sS -X POST -H "Content-Type: application/json" \
  -d '{"txHash":"a813439a652495f45ece8c182f5005a6cbdda952d41dc856f1b4046339a82522"}' \
  http://localhost:3000/api/v1/verify
```

Or visit:

```text
http://localhost:3000/receipts/a813439a652495f45ece8c182f5005a6cbdda952d41dc856f1b4046339a82522
```

Expect `status: "VERIFIED"`, `ledgerSequence: 6466397`, all four `operationChecks` `matched: true`, and valid Ed25519 signatures from both `GCP5W...MH45` and `GDBPI...OQJH`.

---

## Scenario B — Ordinary Claim (`ORDINARY`, No Provider Assistance Needed)

**Evidence Type:** **Deterministic Policy Suite** (unit-tested in `tests/multi-scenario-recovery.test.ts` and `tests/security-and-domain.test.ts`; also reproducible on live Testnet with any Friendbot-funded account).

- **Condition:** Recipient already has enough spendable XLM to create the trustline (`spendableXlmStroops >= trustlineReserveDeltaStroops + estimatedTxFeeStroops`) **or** already holds the required trustline.
- **Expected Disposition:** **`ORDINARY`**
- **Expected `providerFundedRoutePermitted`:** `false`
- **Why:** CLAIMLIFT refuses to route a user through paid provider-funded recovery when they can claim directly on their own.

---

## Scenario C — Blocked Recovery (`BLOCKED`, Engine Rejects Recovery)

**Evidence Type:** **Deterministic Policy Suite** (unit-tested in `tests/multi-scenario-recovery.test.ts` and `tests/security-and-domain.test.ts` — simulated snapshot fixtures, **not** broadcast transactions).

- **Conditions tested:**
  - **Expired claimable balance** (`claimWindow.isExpired === true` → `BLOCKED_CLAIM_EXPIRED`).
  - **Already claimed balance** (`claimStatus === "ALREADY_CLAIMED"` → `BLOCKED_ALREADY_CLAIMED`).
  - **Missing recipient account** (`recipientAccount.exists === false` → `BLOCKED_RECIPIENT_ACCOUNT_MISSING`).
  - **Unauthorized issuer trustline** (`issuerAuthStatus === "REQUIRED_ABSENT"` / `"REVOKED"` → `BLOCKED_ISSUER_AUTH_REQUIRED`).
- **Expected Disposition:** **`BLOCKED`**
- **Expected `providerFundedRoutePermitted`:** `false`
- **Why:** No amount of provider XLM funding can make an expired, already-claimed, or unauthorized balance claimable.

---

## Reproduce Automated Scenarios

```bash
DATABASE_URL="postgresql://postgres:postgres@localhost:5432/claimlift_test" \
TEST_DATABASE_URL="postgresql://postgres:postgres@localhost:5432/claimlift_test" \
npm test
```

## Optional: Run a Fresh Live Testnet Recovery

Follow [docs/testnet-e2e-runbook.md](testnet-e2e-runbook.md) using a disposable Testnet provider keypair and a low-XLM Testnet recipient wallet. Explicit manual browser wallet approval is required before signing or broadcasting.

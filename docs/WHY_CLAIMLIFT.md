# Why CLAIMLIFT 2.0

## The Recovery Primitive

CLAIMLIFT 2.0 is **not** just a UI wrapper for `claimClaimableBalance`. It models blocked issued-asset claiming as a **deterministic, atomic payment-recovery primitive** with seven explicit guarantees:

1. **Diagnose claimability failure** — Reads live Stellar account balances, minimum reserves, subentries, trustlines, issuer authorization flags, and claimant predicates to explain _why_ claiming fails.
2. **Determine eligibility deterministically** — Pure TypeScript policy engine classifies every claim into `ELIGIBLE`, `ORDINARY`, `BLOCKED`, `UNSUPPORTED`, or `UNAVAILABLE` with explicit reason codes. Zero AI or probabilistic logic touches money movement.
3. **Quote a bounded recovery** — Exact `BigInt` stroops arithmetic quotes an outright XLM transfer, provider compensation, fee estimate, and expected net recipient outcome while atomically reserving provider XLM inventory.
4. **Bind the exact transaction to both parties** — Constructs a canonical 4-operation transaction, persists `expectedTxHash` before signing, and requires both recipient and provider to verify and sign the _exact same_ transaction body.
5. **Execute atomically** — Funding, trustline creation, claimable-balance claim, and provider compensation all settle in a single Stellar transaction or all revert together.
6. **Reconcile uncertain outcomes** — Broadcast timeouts transition to `UNKNOWN` and trigger hash-first durable reconciliation instead of blind retries or duplicate funding.
7. **Produce independent proof** — Any third party can pass the transaction hash to `POST /api/v1/verify` or `/receipts/[hash]` to verify the envelope XDR, all 4 canonical operations, and both Ed25519 signatures directly against Horizon Testnet.

---

## Comparison with Alternative Workflows

| Dimension                                             | Manual XLM Top-Up + Claim                                                      | Standard Claimable-Balance UI                      | CLAIMLIFT 2.0 Recovery                                                           |
| ----------------------------------------------------- | ------------------------------------------------------------------------------ | -------------------------------------------------- | -------------------------------------------------------------------------------- |
| **Works when recipient lacks trustline XLM reserve?** | Only after manual out-of-band XLM funding                                      | Fails unless recipient already holds spendable XLM | **Yes** — atomic provider-funded XLM in Op 1                                     |
| **Atomicity**                                         | Multi-step, non-atomic (user may receive XLM and not complete claim/repayment) | Single-op claim only                               | **Atomic 4-op TX** (all-or-nothing)                                              |
| **Fee sponsorship / pre-existing XLM**                | Recipient still needs XLM for fees                                             | Recipient needs spendable XLM for trustline + fee  | Outer source is provider; recipient needs **0** pre-existing spendable XLM       |
| **Failure diagnosis**                                 | Manual inspection                                                              | Generic Horizon error codes                        | Deterministic 5-disposition diagnosis + human-readable reason codes              |
| **Timeout / retry safety**                            | Manual checking                                                                | Often retries submission blindly                   | `UNKNOWN` state + hash-first durable reconciliation worker                       |
| **Independent proof**                                 | Raw explorer lookup                                                            | Raw tx hash link                                   | Dedicated verifier decoding 4 ops + both Ed25519 signatures + effect attribution |

---

## What We Do _Not_ Claim

- Stellar wallets and SDKs **can** compose multi-operation transactions manually — CLAIMLIFT does not claim Stellar lacks that primitive. CLAIMLIFT packages the diagnosis, deterministic policy, inventory reservation, dual-signature coordination, timeout-safe reconciliation, and independent verification into a reusable infrastructure layer.
- CLAIMLIFT uses an **outright XLM transfer** (not Stellar native reserve sponsorship) in its MVP to keep recovery accounting transparent and unambiguous for both parties.

# CLAIMLIFT 2.0 — Hackathon Pitch & Judge Q&A

---

## 30-Second Elevator Pitch

On Stellar, recipients can receive a valid issued-asset claimable balance they literally cannot claim because they lack the `0.5 XLM` trustline reserve plus fees. **CLAIMLIFT 2.0** diagnoses why a claim is blocked using a pure deterministic engine, coordinates a provider-funded **4-operation atomic dual-signature transaction** so the recipient gets funded, creates the trustline, claims the asset, and compensates the provider in a single all-or-nothing transaction, and independently verifies every settlement directly against Stellar Testnet.

---

## 90-Second Technical Explanation

CLAIMLIFT separates deterministic policy from blockchain I/O and persistence:

- **`src/domain/`** holds pure TypeScript models, integer-stroop `BigInt` pricing, an explicit recovery state machine, and a deterministic 5-disposition engine (`ELIGIBLE`, `ORDINARY`, `BLOCKED`, `UNSUPPORTED`, `UNAVAILABLE`). Zero AI, network, or DB calls.
- **`src/stellar/`** isolates Horizon Testnet reads, the canonical 4-operation transaction builder, strict XDR verification, and an independent receipt verifier that checks all 4 operations **and** both Ed25519 signatures directly from Horizon envelope XDR.
- **`src/core/` & `src/db/`** enforce quote expiry, atomic PostgreSQL inventory reservations, idempotency bound to `(session, endpoint, key, bodyDigest)`, durable attempt leases, pre-sign fresh ledger rechecks, hash-first `UNKNOWN` reconciliation via a durable worker (`FOR UPDATE SKIP LOCKED`), and fail-closed Testnet-only guards.
- **Verified Testnet settlement:** Transaction `a813439a652495f45ece8c182f5005a6cbdda952d41dc856f1b4046339a82522` (ledger `#6466397`) recovered `100 TLIFT` for a blocked `1.2 XLM` account (`0.55 XLM` funded, `0.11 TLIFT` compensation, `99.89 TLIFT` net, `400` stroops fee).

---

## 4-Minute Live Demo Script

1. **0:00–0:45 — The Problem (`/inspect`)**
   - Show the blocked account scenario: `1.2 XLM` total, `1.0 XLM` base reserve, only `0.2 XLM` spendable. Creating a trustline needs `0.5 XLM` reserve delta + fee, so ordinary claiming fails.
2. **0:45–1:30 — Deterministic Diagnosis (`/inspect`)**
   - Explain the 5 dispositions (`ELIGIBLE`, `ORDINARY`, `BLOCKED`, `UNSUPPORTED`, `UNAVAILABLE`). Show why CLAIMLIFT rejects `ORDINARY` (self-claimable) and `BLOCKED` (expired/claimed/unauthorized) routes instead of charging unnecessary fees.
3. **1:30–2:30 — Quote & Canonical 4-Op Transaction (`/recover`)**
   - Show the exact `BigInt` stroops breakdown (`0.55 XLM` outright transfer, `0.11 TLIFT` compensation, `99.89 TLIFT` net) and the pre-sign operations review panel before wallet approval.
4. **2:30–3:15 — Security & Failure Handling**
   - Highlight `expectedTxHash` persistence before signing, pre-sign fresh Horizon recheck, dual Ed25519 signature verification on the same body hash, and hash-first `UNKNOWN` reconciliation (never blind resubmission).
5. **3:15–4:00 — Independent Ledger Proof (`/receipts/a813439a...`)**
   - Open the public receipt page for `a813439a652495f45ece8c182f5005a6cbdda952d41dc856f1b4046339a82522` and cross-link to Stellar Expert Testnet (ledger `#6466397`). Emphasize it reads live Horizon Testnet directly — not just our database.

---

## Difficult Judge Questions & Defensible Answers

1. **Why does this problem matter?**
   First-time or low-XLM Stellar accounts receiving issued-asset claimable balances hit an onboarding dead-end: they have a valid on-ledger asset they cannot claim without sourcing XLM out-of-band.
2. **Why can't the recipient simply claim the balance?**
   Issued assets on Stellar require a trustline (`+0.5 XLM` minimum reserve). If spendable XLM is below the reserve delta plus transaction fee, Horizon rejects the claim.
3. **Why is provider funding necessary?**
   When the recipient has insufficient spendable XLM, someone must supply the reserve delta and tx fee. CLAIMLIFT coordinates that atomically with explicit, user-approved compensation.
4. **Why four operations in one transaction?**
   Funding XLM → `changeTrust` → `claimClaimableBalance` → compensation payment all happen atomically inside one transaction. Either all four succeed together or none do — eliminating counterparty risk where one party pays without getting settled.
5. **What happens if the transaction broadcast times out?**
   The attempt transitions to `UNKNOWN` with its pre-persisted `expectedTxHash` and enqueues a durable reconciliation job. The system **never** blindly resubmits an uncertain transaction.
6. **How are both signatures verified?**
   Before co-signing, the server verifies the recipient's Ed25519 signature against `expectedTxHash`. After provider co-signing, it verifies **both** signatures against the exact same unchanged hash. The public receipt verifier (`POST /api/v1/verify`) re-verifies both signatures directly from Horizon `envelope_xdr`.
7. **How do you prevent double spending / overspending?**
   Atomic conditional PostgreSQL updates reserve provider XLM inventory inside a transaction (`available_amount_stroops >= amount`), idempotency keys bind `(session, endpoint, key, bodyDigest)`, durable leases serialize mutations, and Stellar account sequence numbers prevent replay on-ledger.
8. **What happens if the provider disappears?**
   If the provider is offline or lacks inventory, CLAIMLIFT fails closed with `UNAVAILABLE` / `PROVIDER_UNAVAILABLE` rather than fabricating quotes. Because transactions are atomic, an incomplete flow never takes user assets.
9. **Why is this not just a wrapper around Stellar SDK?**
   Stellar SDK builds XDR; it does not provide deterministic claimability policy, atomic multi-request inventory reservation, dual-sig body-hash coordination, pre-sign fresh ledger rechecks, crash-safe `UNKNOWN` hash-first reconciliation, or independent receipt verification.
10. **Who would actually use CLAIMLIFT?**
    Hypothetically (no claimed partnerships yet): Stellar asset issuers, payout/remittance apps, wallets wanting a "recover stuck claim" flow, and ecosystem distribution programs whose recipients hold low native XLM.

# CLAIMLIFT 2.0 — Mainnet Readiness Assessment

CLAIMLIFT 2.0 is currently **Stellar Testnet-only** (`NEXT_PUBLIC_STELLAR_NETWORK=TESTNET`). Testnet assets carry no real monetary value. Before Mainnet operation could be authorized, the following controls are mandatory:

1. **Independent Security & Smart-Contract/Protocol Audit:** Third-party audit of transaction building, XDR verification, SEP-0053 auth, CSRF, and reconciliation state machine.
2. **HSM / KMS Provider Key Custody:** Replace `PROVIDER_SIGNER_SECRET_KEY` environment variables with AWS KMS / GCP Cloud HSM / Fireblocks signing with strict policy enforcement.
3. **Real-Time Asset Valuation & Liquidity Guardrails:** Integrate verified DEX order-book + path-payment depth checks with slippage bounds and oracle sanity checks; never accept unverified fixed compensation for arbitrary Mainnet assets.
4. **Provider Capital & Exposure Controls:** Per-asset daily/hourly caps, automated on-chain balance reconciliation, and sequence-number pooling (or fee-bump / channel accounts) for high concurrency.
5. **High-Availability Database & PITR:** Dedicated Neon Scale/Enterprise compute with Point-in-Time Recovery (`> 0 GB` history), read replicas, and automated alerting.
6. **Legal, Regulatory & User Disclosures:** Jurisdiction-specific compliance review for XLM liquidity/compensation flows and Mainnet risk disclosures.

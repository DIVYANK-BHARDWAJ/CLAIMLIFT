# CLAIMLIFT 2.0 — Operations Runbook

## 1. Health & Readiness Endpoints
- **Liveness (`GET /api/v1/health`):** Process-level check; returns `200` when Next.js is serving (`TESTNET` only). Does not query Neon or Horizon.
- **Readiness (`GET /api/v1/ready`):** Runs `ensureActiveDatabaseConnection()` (`SELECT 1`), checks pending `reconciliation_jobs`, and checks Horizon via the 8-second single-flight cache. Returns `503` if either DB or Horizon is unavailable.

## 2. Emergency Kill Switches
Set in hosting environment secrets without redeploying code:
- `CLAIMLIFT_DISABLE_QUOTES=true` — blocks `POST /api/v1/quotes`
- `CLAIMLIFT_DISABLE_PROVIDER_SIGNING=true` — blocks provider co-signing
- `CLAIMLIFT_DISABLE_SUBMISSION=true` — blocks Horizon transaction broadcast
- `CLAIMLIFT_DISABLE_RECONCILIATION=true` — pauses worker reconciliation ticks
- `CLAIMLIFT_DISABLE_SETTLEMENT=true` — blocks quotes, signing, and submission while keeping reconciliation running

## 3. Monitoring Thresholds
- `/api/v1/ready` `503` rate > 1% over 1 minute → check Neon compute/quota and Stellar Testnet Horizon status.
- `DATABASE_TIMEOUT` (`P2028`) or `DATABASE_LOCK_TIMEOUT` (`55P03`) spikes → inspect `provider_inventories` lock contention or raise Neon `max_cu`.
- `DATABASE_POOL_EXHAUSTED` (`P2024`) → verify `DATABASE_POOL_LIMIT` per instance × replica count fits within Neon pooler budget.
- `reconciliation_jobs` `PENDING` depth growing → scale reconciliation worker replicas (`FOR UPDATE SKIP LOCKED` scales horizontally).

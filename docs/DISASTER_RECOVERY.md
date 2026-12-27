# CLAIMLIFT 2.0 — Disaster Recovery Runbook

## 1. Fail-Closed Policy (No Automatic Failover to Empty DB)
`ensureActiveDatabaseConnection()` in `src/db/client.ts` **fails closed** (`503 DATABASE_UNAVAILABLE`, `Retry-After: 5`) if `DATABASE_URL` is unreachable or suspended.

**Why:** An unreplicated/empty backup database lacks active `provider_inventories`, `inventory_reservations`, `quotes`, `attempts`, `idempotency_records`, `expected_tx_hash`, and `reconciliation_jobs`. Automatically routing writes to an empty database risks split-brain state and duplicate recovery settlements.

## 2. Outage Detection
- Monitor `GET /api/v1/ready` for `503` with `dependencies.database: "unavailable"`.
- Monitor Neon Console compute status (quota/suspension) and application logs for `DATABASE_UNAVAILABLE` / `P1001`.

## 3. RPO & RTO
- **With Neon PITR / Restore Branch (Recommended for Production):** RPO = seconds–minutes (within Neon history window); RTO = ~5–15 minutes (create restore branch, update `DATABASE_URL`/`DIRECT_URL`, verify, redeploy).
- **With Independent Unreplicated Backup Project:** RPO = time since last manual export/sync (cannot recover recent in-flight transactions); use only for fresh Testnet re-provisioning after reconciling on-chain state.

## 4. Recovery & Reconciliation Procedure
1. **Halt write traffic:** Set operational kill switch `CLAIMLIFT_DISABLE_SETTLEMENT=true` (keeps reconciliation active while blocking new quotes/signing/submissions).
2. **Restore database:** In Neon Console, restore `MAIN` to the latest healthy timestamp via PITR / branch restore (or resolve suspension/quota).
3. **Verify schema & data:**
   - Run `npx prisma migrate status` against `DIRECT_URL`.
   - Verify `providers`, `provider_inventories`, `quotes`, `attempts`, and `receipts` row counts.
4. **Reconcile in-flight Stellar transactions:**
   - Start the reconciliation worker (`npx tsx src/worker/run-worker.ts`).
   - Every `SUBMITTED` / `UNKNOWN` attempt with an `expected_tx_hash` is re-queried against Horizon Testnet and finalized via independent receipt verification before any new quote/attempt is permitted.
5. **Reconcile provider inventory:** Compare `provider_inventories.available_amount_stroops + reserved_amount_stroops` against the on-chain provider XLM balance.
6. **Restore traffic:** Clear `CLAIMLIFT_DISABLE_SETTLEMENT` and confirm `GET /api/v1/ready` returns `200`.

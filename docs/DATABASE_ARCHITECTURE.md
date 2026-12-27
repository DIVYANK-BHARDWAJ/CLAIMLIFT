# CLAIMLIFT 2.0 — Database Architecture & Connection Budgets

## 1. Persistence Topology
- **Engine:** PostgreSQL 16+ / Neon PostgreSQL 18.7 (`ap-southeast-1`, timezone `GMT` / UTC).
- **ORM:** Prisma `6.19.3` (`prisma/schema.prisma`) with `16` application tables and `47` `TIMESTAMPTZ(3)` columns.
- **Runtime vs. Migrations:**
  - `DATABASE_URL`: Neon **pooled** (`-pooler`) endpoint with `sslmode=require`, used by Next.js web instances and reconciliation workers.
  - `DIRECT_URL`: Neon **direct** endpoint with `sslmode=require`, used exclusively by Prisma CLI (`prisma migrate deploy`, `prisma migrate status`).

## 2. Connection Pool & Timeout Budgets
`buildPooledDatabaseUrl()` in `src/db/client.ts` enforces explicit per-process pool limits and auto-enables `pgbouncer=true` for `-pooler.` Neon hosts:

| Role | Env Variable | Default | Rationale |
|---|---|---:|---|
| Web Server | `DATABASE_POOL_LIMIT` | `5` | Keeps 4–10 overlapping web instances within 20–50 connections |
| Worker | `WORKER_DATABASE_POOL_LIMIT` | `3` | Reconciliation worker uses `FOR UPDATE SKIP LOCKED` in small batches |
| Pool Wait | `DATABASE_POOL_TIMEOUT_SECONDS` | `10` | Fails fast with `503 DATABASE_POOL_EXHAUSTED` (`Retry-After: 2`) instead of hanging |
| Statement | `DATABASE_STATEMENT_TIMEOUT_MS` | `10000` | Enforced via `SET LOCAL statement_timeout` inside quote reservation tx |
| Lock Wait | `DATABASE_LOCK_TIMEOUT_MS` | `3000` | Enforced via `SET LOCAL lock_timeout` so lock queues fail safely (`503`) |

**Total Connection Budget (Example 4 Web + 2 Overlap + 2 Workers + 2 Admin):**
`(6 × 5) + (2 × 3) + 2 = 38` concurrent PostgreSQL connections, well below Neon's pooler ceiling (`max_connections = 901`).

## 3. Pagination, Indexing & Concurrency
- **Cursor Pagination:** `GET /api/v1/attempts` uses `attempts_recipient_public_key_updated_at_id_idx` (`limit` default `25`, max `100`, `0.235ms` at 100k rows).
- **Quote Expiry Sweep:** `sweepExpiredQuotes` uses `quotes_status_expires_at_idx` (`0.511ms` at 100k rows).
- **Summary Aggregation:** `getSummary()` uses SQL `GROUP BY` (`getSummaryStats()`) + `countAll()` instead of loading full tables.
- **Inventory Reservation:** Single `provider_inventories` row per `(provider_id, network, asset_code, asset_issuer)` with lock-free `findFirst` pre-check and atomic conditional `UPDATE` as the final statement before commit (`0` negative inventory, `0` deadlocks).
- **Stellar Sequence Contention Note:** For the MVP single-provider Testnet route, provider co-signing serializes on one provider account sequence number; multi-bucket inventory sharding is intentionally deferred until sustained quote creation exceeds ~100 simultaneous quotes/wave.

## 4. Automated Maintenance Retention
The reconciliation worker runs `cleanupExpiredOperationalRecords()` every `60s` using `FOR UPDATE SKIP LOCKED` in batches of `100`:
- `rate_limit_buckets`: deleted when `reset_at <= now`
- `auth_challenges`: deleted `1 hour` after `expires_at`
- `auth_sessions`: deleted `24 hours` after `expires_at` or `revoked_at`
- `idempotency_records`: deleted when `expires_at <= now`
- `attempt_leases`: deleted `1 hour` after `expires_at` when `status <> 'ACTIVE'`

**Never deleted:** `receipts`, `audit_logs`, `quotes`, `attempts`, `inventory_reservations`, `reconciliation_jobs`.

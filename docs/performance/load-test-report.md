# CLAIMLIFT 2.0 — 100-Concurrent-User Performance & Bottleneck Report

- **Date:** 2026-12-26T03:36:17Z
- **Run ID:** `lt_1798256054584`
- **Target:** Isolated Next.js 16.5.3 production server (`http://127.0.0.1:3010`) + PostgreSQL 16.14 (`claimlift_load_test`, `max_connections = 100`)
- **Hardware:** 12-core AMD Ryzen 7 7445HS, 16.40 GB RAM, Node.js v24.14.0 (Windows)
- **Raw Metrics:** [raw-results.json](file:///c:/Users/DIVYANK%20BHARDWAJ/Desktop/Projects/CLAIMLIFT/CLAIMLIFT/docs/performance/raw-results.json)
- **Harness:** [run-load-suite.ts](file:///c:/Users/DIVYANK%20BHARDWAJ/Desktop/Projects/CLAIMLIFT/CLAIMLIFT/scripts/load/run-load-suite.ts) & [load-config.json](file:///c:/Users/DIVYANK%20BHARDWAJ/Desktop/Projects/CLAIMLIFT/CLAIMLIFT/scripts/load/load-config.json)

## Key Bottlenecks Identified

1. **[HIGH] `GET /api/v1/ready` Synchronous Horizon Dependency:**
   - Every `/api/v1/ready` call executes a live `fetchLatestLedger()` against `horizon-testnet.stellar.org`. Under 100 concurrent users, p95 latency spiked to `649.62ms` (sustained) / `711.73ms` (ramp) and max latency hit `2620.05ms` (burst). Without a running worker process on the load-test DB, `/ready` returned `503`.
   - **Recommendation:** Cache Horizon readiness checks with a short 5–10s TTL in `/api/v1/ready` so load-balancer health probes do not amplify Horizon traffic.
2. **[HIGH] PostgreSQL Rate-Limit Bucket Contention & Shared-NAT Throttling:**
   - `enforceRateLimit()` performs up to 3 sequential PostgreSQL `INSERT ... ON CONFLICT DO UPDATE` queries per authenticated request (`ip`, `sess`, `rcpt`). Under shared NAT (`127.0.0.1`), 15/25 rapid `auth/challenge` requests were throttled with `429 RATE_LIMITED`. Across 100 multi-IP users in `sustained_100`, `5,714` of `9,287` requests returned `429` once per-IP 1-minute quotas (`10/min` auth, `60/min` health) were reached.
   - **Recommendation:** Batch rate-limit bucket upserts into a single SQL statement or use Redis/Upstash in multi-instance production; document per-IP limits clearly for NAT-heavy environments.
3. **[MEDIUM] Single-Row `ProviderInventory` Lock Serialization (`Mode C`):**
   - Reserving XLM for 100 concurrent `createQuote` calls serialized on a single `provider_inventories` row lock, pushing `createQuote` p95 latency to `607.32ms` (compared to `265.96ms` p95 for `acceptQuoteAndCreateAttemptTx`), though **100/100 quotes succeeded with 0 deadlocks and 0 negative inventory**.
   - **Recommendation:** Keep single-row locking for strict MVP safety, or shard inventory buckets if scaling beyond 100+ concurrent quote creations/sec.
4. **[LOW] Worker Queue Scaling (`Mode E`):**
   - Using `FOR UPDATE SKIP LOCKED`, 100 reconciliation jobs completed in `1.29s` (1 worker), `1.17s` (2 workers, `128.72 jobs/sec`), and `0.62s` (4 workers, `241.30 jobs/sec`) with **0 deadlocks** and **0 duplicate receipts**.

## Scope & Limitations

- Condensed local durations (`15s` baseline, `10s`/stage ramp, `30s` sustained, `15s` burst) were used rather than multi-minute soak tests.
- Quote/attempt/worker modes (`Mode C`, `Mode D`, `Mode E`) used mocked Horizon responses; no 100 real Stellar Testnet transactions were broadcast.
- `POST /api/v1/auth/verify` in `authPrep` returned `401 INVALID_SIGNATURE` (`100/100`) because the load script signed raw UTF-8 rather than SEP-0053 canonical wallet payload, so `GET /api/v1/auth/session` and `GET /api/v1/attempts` were not exercised in the HTTP loop.

# CLAIMLIFT 2.0 — Environment Variables Reference

All environment variables are validated by [`src/config/env.ts`](../src/config/env.ts). Never prefix server-only secrets with `NEXT_PUBLIC_`.

## 1. Public Configuration (Safe for Browser)
| Variable | Default / Example | Purpose |
| --- | --- | --- |
| `NEXT_PUBLIC_STELLAR_NETWORK` | `TESTNET` | Enforces Testnet-only mode (any other value fails closed). |
| `NEXT_PUBLIC_STELLAR_NETWORK_PASSPHRASE` | `Test SDF Network ; September 2015` | Validates Testnet passphrase. |
| `NEXT_PUBLIC_HORIZON_URL` | `https://horizon-testnet.stellar.org` | Stellar Testnet Horizon endpoint. |
| `NEXT_PUBLIC_APP_DOMAIN` | `claimlift.testnet.local` | Fallback auth domain if `CLAIMLIFT_AUTH_DOMAIN` is unset. |

## 2. Runtime Database Credentials (Server-Only)
| Variable | Default / Example | Purpose |
| --- | --- | --- |
| `DATABASE_URL` | Pooled `-pooler` Neon URL (`sslmode=require`) | Required runtime connection for Next.js API and worker. |
| `DATABASE_POOL_LIMIT` | `5` (1–50) | Prisma connection limit for web server. |
| `WORKER_DATABASE_POOL_LIMIT` | `3` (1–20) | Prisma connection limit for reconciliation worker. |
| `DATABASE_POOL_TIMEOUT_SECONDS` | `10` (1–60) | Connection pool wait timeout. |
| `DATABASE_STATEMENT_TIMEOUT_MS` | `10000` (1000–60000) | Per-statement SQL timeout. |
| `DATABASE_LOCK_TIMEOUT_MS` | `3000` (500–15000) | Row-lock wait timeout. |
| `DATABASE_PGBOUNCER` | Auto-detected from `-pooler.` | Enables PgBouncer transaction-pooling compatibility. |

## 3. Migration Credentials (Admin / CI Only — Never Share with Teammate Runtime)
| Variable | Default / Example | Purpose |
| --- | --- | --- |
| `DIRECT_URL` | Non-pooled Neon URL (`sslmode=require`) | Used by `prisma migrate deploy` and `prisma migrate status`. |

## 4. Authentication & Origin Security (Server-Only)
| Variable | Default / Example | Purpose |
| --- | --- | --- |
| `CLAIMLIFT_CSRF_SECRET` | Random >= 32 chars | HMAC secret for CSRF token validation (dev fallback exists; set strong secret in deployed envs). |
| `CLAIMLIFT_ALLOWED_ORIGINS` | `http://localhost:3000,http://127.0.0.1:3000` | Comma-separated trusted origins (`*` is forbidden). |
| `CLAIMLIFT_AUTH_DOMAIN` | `claimlift.testnet.local` | Domain string bound into SEP-0053 auth challenges. |

## 5. Provider & Demo Signing Secrets (Server-Only, Isolated per Environment)
| Variable | Default / Example | Purpose |
| --- | --- | --- |
| `PROVIDER_SIGNER_SECRET_KEY` | Stellar `S...` Testnet secret | Co-signs Route C provider-funded transactions. Never share MAIN keys. |
| `DEMO_CLAIM_ENABLED` | `false` | Enables `POST /api/v1/demo/claim` for judge/user Testnet demo claims. |
| `DEMO_ASSET_CODE` | `CLDEMO` | Asset code minted by the reusable demo issuer. |
| `DEMO_ISSUER_SECRET_KEY` | Stellar `S...` Testnet secret | Reusable Testnet demo issuer key. Never share MAIN keys. |

## 6. Worker & Operational Tuning (Server-Only)
| Variable | Default | Purpose |
| --- | --- | --- |
| `CLAIMLIFT_MAX_LEDGER_AGE_SECONDS` | `120` (10–3600) | Maximum Horizon ledger staleness before failing closed. |
| `CLAIMLIFT_SUBMISSION_TIMEOUT_MS` | `15000` (1000–60000) | Strict Horizon submission timeout before `UNKNOWN` + reconciliation. |
| `CLAIMLIFT_WORKER_POLL_INTERVAL_MS` | `5000` (500–300000) | Worker polling interval. |
| `CLAIMLIFT_WORKER_BATCH_SIZE` | `10` (1–100) | Max jobs/quotes swept per worker tick. |
| `CLAIMLIFT_WORKER_MAX_RETRIES` | `8` (1–50) | Max reconciliation retries before `FAILED`. |
| `CLAIMLIFT_WORKER_LOCK_TTL_MS` | `30000` (5000–300000) | Worker job lease TTL for crash recovery. |

## 7. Operational Kill Switches (Server-Only)
| Variable | Default | Purpose |
| --- | --- | --- |
| `CLAIMLIFT_DISABLE_QUOTES` | `false` | Disables new Route C quote creation (`503`). |
| `CLAIMLIFT_DISABLE_PROVIDER_SIGNING` | `false` | Disables provider co-signing (`503`). |
| `CLAIMLIFT_DISABLE_SUBMISSION` | `false` | Disables transaction submission (`503`). |
| `CLAIMLIFT_DISABLE_RECONCILIATION` | `false` | Pauses reconciliation worker ticks (`503`). |
| `CLAIMLIFT_DISABLE_SETTLEMENT` | `false` | Disables all settlement/signing/submission (`503`). |

## 8. Development / Testing Only
| Variable | Purpose |
| --- | --- |
| `TEST_DATABASE_URL` | Isolated local PostgreSQL URL for `vitest` (`claimlift_test`). Never point at Neon MAIN or BACKUP. |

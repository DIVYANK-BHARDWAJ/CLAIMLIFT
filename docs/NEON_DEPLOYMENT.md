# CLAIMLIFT 2.0 — Neon PostgreSQL Deployment Guide (Stellar Testnet)

This guide covers configuring and deploying the CLAIMLIFT 2.0 PostgreSQL database on **Neon** for the Stellar Testnet MVP.

## 1. Connection Strings (Pooled vs. Direct)

CLAIMLIFT uses Prisma `6.19.3` with two environment variables in `prisma/schema.prisma`:

| Variable | Endpoint Type | Used By | Purpose |
|---|---|---|---|
| `DATABASE_URL` | **Pooled** (`-pooler` host, `sslmode=require`) | Next.js web server & reconciliation worker | Runtime queries, transactions, rate limiting, and worker job leasing |
| `DIRECT_URL` | **Direct** (non-pooled host, `sslmode=require`) | Prisma CLI (`prisma migrate deploy`, `prisma migrate status`) | Schema migrations and advisory locks (PgBouncer transaction pooling does not support Prisma migration locks) |

For local single-instance PostgreSQL development, set `DIRECT_URL` to the same URL as `DATABASE_URL`.

## 2. Private Local Configuration (`.env.local`)

1. Copy `.env.example` to `.env.local` (`.env.local` is gitignored — never commit it or paste credentials into logs or chat).
2. Set `DATABASE_URL` to your Neon **pooled** connection string (`?sslmode=require`).
3. Set `DIRECT_URL` to your Neon **direct** connection string (`?sslmode=require`).
4. Keep `NEXT_PUBLIC_STELLAR_NETWORK=TESTNET`.

## 3. Running Migrations Safely

Prisma CLI automatically reads `.env`, **not** `.env.local`. Load `.env.local` into your current shell process without echoing values before running Prisma commands:

**PowerShell:**
```powershell
Get-Content .env.local | ForEach-Object {
  if ($_ -match '^([^#=]+)=(.*)$') {
    [Environment]::SetEnvironmentVariable($matches[1].Trim(), $matches[2].Trim(), 'Process')
  }
}
npx prisma generate
npx prisma migrate deploy
npx prisma migrate status
```

**Bash:**
```bash
set -a; source .env.local; set +a
npx prisma generate
npx prisma migrate deploy
npx prisma migrate status
```

Never run `prisma migrate dev`, `prisma migrate reset`, or `prisma db push` against a deployed Neon database.

## 4. Pointing Web Server & Worker at the Same Database

Both the Next.js server (`npm run start`) and the dedicated reconciliation worker (`npx tsx src/worker/run-worker.ts`) read `DATABASE_URL` via `getPrismaClient()`. Ensure both processes receive the exact same `DATABASE_URL` (and `DIRECT_URL` if running CLI commands) in your hosting platform's secret manager.

Verify connectivity and readiness after starting both processes:
- `GET /api/v1/health` → `200` (`status: "ok"`, `network: "TESTNET"`)
- `GET /api/v1/ready` → `200` (`ready: true`, `dependencies.database: "ok"`, `worker.enabled: true`)

## 5. Hosting Platform Configuration

In your hosting provider (e.g., Vercel / Railway / Render / Fly.io):
- Add `DATABASE_URL` (Neon pooled URL, `sslmode=require`) and `DIRECT_URL` (Neon direct URL, `sslmode=require`) as **encrypted server-only environment variables** (never `NEXT_PUBLIC_`).
- Configure `NEXT_PUBLIC_STELLAR_NETWORK=TESTNET`, `CLAIMLIFT_CSRF_SECRET`, `CLAIMLIFT_ALLOWED_ORIGINS`, and `PROVIDER_SIGNER_SECRET_KEY` in the same secret manager.
- Run `npx prisma migrate deploy` as a release/pre-deploy step using `DIRECT_URL`.

## 6. Empty Deployed DB vs. Seeded Testnet Demo DB

- **Empty deployed database:** After `prisma migrate deploy`, all 13 tables and `TIMESTAMPTZ` columns exist, `GET /api/v1/ready` reports `database: "ok"`, and no provider or quote rows exist yet (`providerConnected: false` until a Testnet provider is registered).
- **Seeded Testnet demo environment:** Only after explicitly running `npx tsx scripts/seed-testnet-provider.ts` with a disposable Testnet `PROVIDER_SIGNER_SECRET_KEY` does the database contain an `ACTIVE` Testnet provider and XLM inventory row for paid recovery quotes. Never copy local test quotes, attempts, sessions, or receipts into Neon.

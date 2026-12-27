# CLAIMLIFT 2.0 — Teammate Setup & Handover Guide

## 1. Repository & Branch
- **Repository:** `https://github.com/DivyankBhardwaj06/CLAIMLIFT`
- **Branch:** `Divyank`

```bash
git clone -b Divyank https://github.com/DivyankBhardwaj06/CLAIMLIFT.git
cd CLAIMLIFT
npm ci
```

## 2. Environment Configuration (Using Existing Neon MAIN)
1. Copy `.env.teammate.example` to `.env.local` (or use the private `.env.teammate.local` file provided separately by the project owner after final credential rotation, renamed to `.env.local`).
2. Populate `DATABASE_URL` (pooled) and `DIRECT_URL` (direct) with the **Neon MAIN** credentials provided separately by the project owner.
3. Generate your own local `CLAIMLIFT_CSRF_SECRET` (at least 32 random characters).
4. **Never** commit `.env.local` or `.env.teammate.local`, **never** share `CLAIMLIFT BACKUP` credentials, and **never** expose `DATABASE_URL` in `NEXT_PUBLIC_*` variables or browser code.
   > **Security Note:** Because `DATABASE_URL` connects to Neon `MAIN`, keep `.env.local` strictly server-side and never run `prisma migrate reset`, `prisma db push`, `DROP`, `TRUNCATE`, or `vitest` against Neon `MAIN`.

## 3. Generate Prisma Client & Run Locally
```bash
npx prisma generate
npm run dev
```

## 4. Worker Coordination & Provider Signing Rules (CRITICAL)
Because both laptops share **Neon MAIN**:
- **Do not run a second `npx tsx src/worker/run-worker.ts` process** if the primary worker is already running against Neon `MAIN`.
- **Do not sign Route C transactions concurrently** using the same `PROVIDER_SIGNER_SECRET_KEY` from two laptops at once—concurrent transactions from the same Stellar source account will collide on sequence numbers (`tx_bad_seq`).
- **Do not run `prisma migrate deploy` or `prisma migrate dev` concurrently** from two laptops against Neon `MAIN`. Only run `npx prisma generate` locally.
- **Route A (`DIRECT_CLAIM`) and Route B (`SELF_FUNDED_TRUSTLINE_AND_CLAIM`)** work fully without `PROVIDER_SIGNER_SECRET_KEY` or a local worker.

## 5. Health & Readiness Checks
- `GET http://localhost:3000/api/v1/health` → `200` (`status: "ok"`)
- `GET http://localhost:3000/api/v1/ready` → `200` when Neon `MAIN` and Stellar Testnet Horizon are reachable.

## 6. Key API References
- OpenAPI 3.1 spec: [`docs/openapi.yaml`](./openapi.yaml)
- Route A/B & Exposure Cap contracts: [`docs/SELF_RECOVERY_AND_EXPOSURE_API.md`](./SELF_RECOVERY_AND_EXPOSURE_API.md)
- Environment variables: [`docs/ENVIRONMENT_VARIABLES.md`](./ENVIRONMENT_VARIABLES.md)

## 7. Automated Tests (Isolated Local PostgreSQL Only)
Never run `vitest` against Neon `MAIN` or `BACKUP` (tests clean up test rows). Always point `TEST_DATABASE_URL` at a local Docker/PostgreSQL 16 instance (`claimlift_test`):
```bash
npx vitest run --maxWorkers=1
```

## 8. Troubleshooting & Known Limitations
- **`DATABASE_URL` rejected or `P1001`:** Verify `sslmode=require&channel_binding=require` and `-pooler` host for `DATABASE_URL`; Neon may take ~1–2s to cold-start on first query.
- **Worker-dependent features:** Automatic `UNKNOWN` transaction reconciliation, orphaned `SUBMITTED` recovery, quote expiry sweeping, and ephemeral table cleanup require one active `src/worker/run-worker.ts` instance.

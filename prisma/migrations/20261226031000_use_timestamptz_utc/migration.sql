-- Convert all TIMESTAMP(3) columns to TIMESTAMPTZ(3) interpreting existing Prisma-written values as UTC instants.

ALTER TABLE "providers"
  ALTER COLUMN "created_at" TYPE TIMESTAMPTZ(3) USING "created_at" AT TIME ZONE 'UTC',
  ALTER COLUMN "updated_at" TYPE TIMESTAMPTZ(3) USING "updated_at" AT TIME ZONE 'UTC';

ALTER TABLE "provider_inventories"
  ALTER COLUMN "lease_expires_at" TYPE TIMESTAMPTZ(3) USING "lease_expires_at" AT TIME ZONE 'UTC',
  ALTER COLUMN "created_at" TYPE TIMESTAMPTZ(3) USING "created_at" AT TIME ZONE 'UTC',
  ALTER COLUMN "updated_at" TYPE TIMESTAMPTZ(3) USING "updated_at" AT TIME ZONE 'UTC';

ALTER TABLE "inventory_reservations"
  ALTER COLUMN "expires_at" TYPE TIMESTAMPTZ(3) USING "expires_at" AT TIME ZONE 'UTC',
  ALTER COLUMN "released_at" TYPE TIMESTAMPTZ(3) USING "released_at" AT TIME ZONE 'UTC',
  ALTER COLUMN "consumed_at" TYPE TIMESTAMPTZ(3) USING "consumed_at" AT TIME ZONE 'UTC',
  ALTER COLUMN "created_at" TYPE TIMESTAMPTZ(3) USING "created_at" AT TIME ZONE 'UTC',
  ALTER COLUMN "updated_at" TYPE TIMESTAMPTZ(3) USING "updated_at" AT TIME ZONE 'UTC';

ALTER TABLE "claim_snapshots"
  ALTER COLUMN "observed_at" TYPE TIMESTAMPTZ(3) USING "observed_at" AT TIME ZONE 'UTC',
  ALTER COLUMN "created_at" TYPE TIMESTAMPTZ(3) USING "created_at" AT TIME ZONE 'UTC';

ALTER TABLE "eligibility_results"
  ALTER COLUMN "created_at" TYPE TIMESTAMPTZ(3) USING "created_at" AT TIME ZONE 'UTC';

ALTER TABLE "quotes"
  ALTER COLUMN "expires_at" TYPE TIMESTAMPTZ(3) USING "expires_at" AT TIME ZONE 'UTC',
  ALTER COLUMN "created_at" TYPE TIMESTAMPTZ(3) USING "created_at" AT TIME ZONE 'UTC',
  ALTER COLUMN "updated_at" TYPE TIMESTAMPTZ(3) USING "updated_at" AT TIME ZONE 'UTC';

ALTER TABLE "attempts"
  ALTER COLUMN "created_at" TYPE TIMESTAMPTZ(3) USING "created_at" AT TIME ZONE 'UTC',
  ALTER COLUMN "updated_at" TYPE TIMESTAMPTZ(3) USING "updated_at" AT TIME ZONE 'UTC',
  ALTER COLUMN "submitted_at" TYPE TIMESTAMPTZ(3) USING "submitted_at" AT TIME ZONE 'UTC',
  ALTER COLUMN "confirmed_at" TYPE TIMESTAMPTZ(3) USING "confirmed_at" AT TIME ZONE 'UTC',
  ALTER COLUMN "failed_at" TYPE TIMESTAMPTZ(3) USING "failed_at" AT TIME ZONE 'UTC';

ALTER TABLE "idempotency_records"
  ALTER COLUMN "created_at" TYPE TIMESTAMPTZ(3) USING "created_at" AT TIME ZONE 'UTC',
  ALTER COLUMN "expires_at" TYPE TIMESTAMPTZ(3) USING "expires_at" AT TIME ZONE 'UTC';

ALTER TABLE "attempt_leases"
  ALTER COLUMN "acquired_at" TYPE TIMESTAMPTZ(3) USING "acquired_at" AT TIME ZONE 'UTC',
  ALTER COLUMN "expires_at" TYPE TIMESTAMPTZ(3) USING "expires_at" AT TIME ZONE 'UTC',
  ALTER COLUMN "released_at" TYPE TIMESTAMPTZ(3) USING "released_at" AT TIME ZONE 'UTC';

ALTER TABLE "transaction_events"
  ALTER COLUMN "created_at" TYPE TIMESTAMPTZ(3) USING "created_at" AT TIME ZONE 'UTC';

ALTER TABLE "receipts"
  ALTER COLUMN "verified_at" TYPE TIMESTAMPTZ(3) USING "verified_at" AT TIME ZONE 'UTC',
  ALTER COLUMN "created_at" TYPE TIMESTAMPTZ(3) USING "created_at" AT TIME ZONE 'UTC';

ALTER TABLE "reconciliation_jobs"
  ALTER COLUMN "next_run_at" TYPE TIMESTAMPTZ(3) USING "next_run_at" AT TIME ZONE 'UTC',
  ALTER COLUMN "locked_until" TYPE TIMESTAMPTZ(3) USING "locked_until" AT TIME ZONE 'UTC',
  ALTER COLUMN "created_at" TYPE TIMESTAMPTZ(3) USING "created_at" AT TIME ZONE 'UTC',
  ALTER COLUMN "updated_at" TYPE TIMESTAMPTZ(3) USING "updated_at" AT TIME ZONE 'UTC';

ALTER TABLE "audit_logs"
  ALTER COLUMN "created_at" TYPE TIMESTAMPTZ(3) USING "created_at" AT TIME ZONE 'UTC';

ALTER TABLE "auth_challenges"
  ALTER COLUMN "issued_at" TYPE TIMESTAMPTZ(3) USING "issued_at" AT TIME ZONE 'UTC',
  ALTER COLUMN "expires_at" TYPE TIMESTAMPTZ(3) USING "expires_at" AT TIME ZONE 'UTC',
  ALTER COLUMN "consumed_at" TYPE TIMESTAMPTZ(3) USING "consumed_at" AT TIME ZONE 'UTC',
  ALTER COLUMN "created_at" TYPE TIMESTAMPTZ(3) USING "created_at" AT TIME ZONE 'UTC';

ALTER TABLE "auth_sessions"
  ALTER COLUMN "created_at" TYPE TIMESTAMPTZ(3) USING "created_at" AT TIME ZONE 'UTC',
  ALTER COLUMN "expires_at" TYPE TIMESTAMPTZ(3) USING "expires_at" AT TIME ZONE 'UTC',
  ALTER COLUMN "revoked_at" TYPE TIMESTAMPTZ(3) USING "revoked_at" AT TIME ZONE 'UTC',
  ALTER COLUMN "last_seen_at" TYPE TIMESTAMPTZ(3) USING "last_seen_at" AT TIME ZONE 'UTC';

ALTER TABLE "rate_limit_buckets"
  ALTER COLUMN "reset_at" TYPE TIMESTAMPTZ(3) USING "reset_at" AT TIME ZONE 'UTC',
  ALTER COLUMN "updated_at" TYPE TIMESTAMPTZ(3) USING "updated_at" AT TIME ZONE 'UTC';

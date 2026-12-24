-- CreateTable
CREATE TABLE "providers" (
    "id" TEXT NOT NULL,
    "public_key" TEXT NOT NULL,
    "network" TEXT NOT NULL DEFAULT 'TESTNET',
    "supported_assets" JSONB NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'ACTIVE',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "providers_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "provider_inventories" (
    "id" TEXT NOT NULL,
    "provider_id" TEXT NOT NULL,
    "network" TEXT NOT NULL DEFAULT 'TESTNET',
    "asset_code" TEXT NOT NULL,
    "asset_issuer" TEXT,
    "available_amount_stroops" BIGINT NOT NULL,
    "reserved_amount_stroops" BIGINT NOT NULL DEFAULT 0,
    "min_claim_amount_stroops" BIGINT NOT NULL,
    "max_claim_amount_stroops" BIGINT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'ACTIVE',
    "lease_owner" TEXT,
    "lease_expires_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "provider_inventories_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "claim_snapshots" (
    "id" TEXT NOT NULL,
    "network" TEXT NOT NULL,
    "balance_id" TEXT NOT NULL,
    "asset_code" TEXT NOT NULL,
    "asset_issuer" TEXT NOT NULL,
    "claimant_public_key" TEXT NOT NULL,
    "amount_stroops" BIGINT NOT NULL,
    "claim_window" JSONB NOT NULL,
    "ledger_sequence" INTEGER NOT NULL,
    "observed_at" TIMESTAMP(3) NOT NULL,
    "snapshot_hash" TEXT NOT NULL,
    "raw_snapshot" JSONB NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "claim_snapshots_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "eligibility_results" (
    "id" TEXT NOT NULL,
    "claim_snapshot_id" TEXT NOT NULL,
    "disposition" TEXT NOT NULL,
    "reason_codes" JSONB NOT NULL,
    "recovery_methods" JSONB NOT NULL,
    "policy_version" TEXT NOT NULL,
    "explanation" TEXT NOT NULL,
    "estimated_required_xlm_stroops" BIGINT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "eligibility_results_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "quotes" (
    "id" TEXT NOT NULL,
    "session_id" TEXT NOT NULL,
    "recipient_public_key" TEXT NOT NULL,
    "balance_id" TEXT NOT NULL,
    "asset_code" TEXT NOT NULL,
    "asset_issuer" TEXT NOT NULL,
    "provider_id" TEXT NOT NULL,
    "provider_public_key" TEXT NOT NULL,
    "policy_version" TEXT NOT NULL,
    "network" TEXT NOT NULL DEFAULT 'TESTNET',
    "funding_mechanism" TEXT NOT NULL DEFAULT 'OUTRIGHT_XLM_TRANSFER',
    "gross_claim_amount_stroops" BIGINT NOT NULL,
    "xlm_funding_stroops" BIGINT NOT NULL,
    "provider_compensation_stroops" BIGINT NOT NULL,
    "platform_fee_stroops" BIGINT NOT NULL,
    "estimated_network_fee_stroops" BIGINT NOT NULL,
    "trustline_reserve_delta_stroops" BIGINT NOT NULL,
    "expected_net_asset_amount_stroops" BIGINT NOT NULL,
    "expected_remaining_spendable_xlm_stroops" BIGINT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'ACTIVE',
    "expires_at" TIMESTAMP(3) NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "quotes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "attempts" (
    "id" TEXT NOT NULL,
    "session_id" TEXT NOT NULL,
    "quote_id" TEXT NOT NULL,
    "recipient_public_key" TEXT NOT NULL,
    "balance_id" TEXT NOT NULL,
    "asset_code" TEXT NOT NULL,
    "asset_issuer" TEXT NOT NULL,
    "network" TEXT NOT NULL DEFAULT 'TESTNET',
    "status" TEXT NOT NULL,
    "idempotency_key" TEXT NOT NULL,
    "request_body_digest" TEXT NOT NULL,
    "tx_body_hash" TEXT,
    "expected_tx_hash" TEXT,
    "ledger_sequence" INTEGER,
    "last_error_code" TEXT,
    "reconciliation_attempts" INTEGER NOT NULL DEFAULT 0,
    "draft_tx_xdr" TEXT,
    "recipient_signed_tx_xdr" TEXT,
    "signed_tx_xdr" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "submitted_at" TIMESTAMP(3),
    "confirmed_at" TIMESTAMP(3),
    "failed_at" TIMESTAMP(3),

    CONSTRAINT "attempts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "idempotency_records" (
    "id" TEXT NOT NULL,
    "idempotency_key" TEXT NOT NULL,
    "endpoint" TEXT NOT NULL,
    "session_id" TEXT NOT NULL,
    "request_body_digest" TEXT NOT NULL,
    "attempt_id" TEXT NOT NULL,
    "response_status" INTEGER,
    "response_body" JSONB,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expires_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "idempotency_records_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "attempt_leases" (
    "id" TEXT NOT NULL,
    "attempt_id" TEXT NOT NULL,
    "owner_token" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'ACTIVE',
    "acquired_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expires_at" TIMESTAMP(3) NOT NULL,
    "released_at" TIMESTAMP(3),

    CONSTRAINT "attempt_leases_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "transaction_events" (
    "id" TEXT NOT NULL,
    "attempt_id" TEXT NOT NULL,
    "event_type" TEXT NOT NULL,
    "previous_state" TEXT,
    "next_state" TEXT NOT NULL,
    "actor_type" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "safe_metadata" JSONB,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "transaction_events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "receipts" (
    "id" TEXT NOT NULL,
    "attempt_id" TEXT NOT NULL,
    "quote_id" TEXT NOT NULL,
    "tx_hash" TEXT NOT NULL,
    "network" TEXT NOT NULL DEFAULT 'TESTNET',
    "balance_id" TEXT NOT NULL,
    "asset_code" TEXT NOT NULL,
    "asset_issuer" TEXT NOT NULL,
    "recipient_public_key" TEXT NOT NULL,
    "provider_public_key" TEXT NOT NULL,
    "actual_gross_claimed_stroops" BIGINT NOT NULL,
    "actual_provider_compensation_stroops" BIGINT NOT NULL,
    "actual_recipient_net_stroops" BIGINT NOT NULL,
    "actual_xlm_funded_stroops" BIGINT NOT NULL,
    "actual_network_fee_stroops" BIGINT NOT NULL,
    "ledger_sequence" INTEGER NOT NULL,
    "verification_status" TEXT NOT NULL,
    "operation_checks" JSONB NOT NULL,
    "verified_at" TIMESTAMP(3) NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "receipts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "reconciliation_jobs" (
    "id" TEXT NOT NULL,
    "attempt_id" TEXT NOT NULL,
    "expected_tx_hash" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "attempt_count" INTEGER NOT NULL DEFAULT 0,
    "next_run_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "locked_by" TEXT,
    "locked_until" TIMESTAMP(3),
    "last_error" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "reconciliation_jobs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "audit_logs" (
    "id" TEXT NOT NULL,
    "actor_type" TEXT NOT NULL,
    "actor_id" TEXT,
    "action" TEXT NOT NULL,
    "resource_type" TEXT NOT NULL,
    "resource_id" TEXT NOT NULL,
    "safe_metadata" JSONB,
    "ip_address" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "audit_logs_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "providers_public_key_key" ON "providers"("public_key");

-- CreateIndex
CREATE INDEX "providers_network_status_idx" ON "providers"("network", "status");

-- CreateIndex
CREATE INDEX "provider_inventories_provider_id_status_idx" ON "provider_inventories"("provider_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "provider_inventories_provider_id_network_asset_code_asset_i_key" ON "provider_inventories"("provider_id", "network", "asset_code", "asset_issuer");

-- CreateIndex
CREATE INDEX "claim_snapshots_balance_id_claimant_public_key_idx" ON "claim_snapshots"("balance_id", "claimant_public_key");

-- CreateIndex
CREATE INDEX "claim_snapshots_snapshot_hash_idx" ON "claim_snapshots"("snapshot_hash");

-- CreateIndex
CREATE INDEX "eligibility_results_claim_snapshot_id_idx" ON "eligibility_results"("claim_snapshot_id");

-- CreateIndex
CREATE INDEX "quotes_recipient_public_key_status_idx" ON "quotes"("recipient_public_key", "status");

-- CreateIndex
CREATE INDEX "quotes_session_id_idx" ON "quotes"("session_id");

-- CreateIndex
CREATE INDEX "quotes_expires_at_idx" ON "quotes"("expires_at");

-- CreateIndex
CREATE UNIQUE INDEX "attempts_quote_id_key" ON "attempts"("quote_id");

-- CreateIndex
CREATE UNIQUE INDEX "attempts_expected_tx_hash_key" ON "attempts"("expected_tx_hash");

-- CreateIndex
CREATE INDEX "attempts_recipient_public_key_status_idx" ON "attempts"("recipient_public_key", "status");

-- CreateIndex
CREATE INDEX "attempts_status_updated_at_idx" ON "attempts"("status", "updated_at");

-- CreateIndex
CREATE INDEX "attempts_session_id_idx" ON "attempts"("session_id");

-- CreateIndex
CREATE INDEX "idempotency_records_expires_at_idx" ON "idempotency_records"("expires_at");

-- CreateIndex
CREATE UNIQUE INDEX "idempotency_records_session_id_endpoint_idempotency_key_key" ON "idempotency_records"("session_id", "endpoint", "idempotency_key");

-- CreateIndex
CREATE UNIQUE INDEX "attempt_leases_attempt_id_key" ON "attempt_leases"("attempt_id");

-- CreateIndex
CREATE INDEX "attempt_leases_attempt_id_expires_at_idx" ON "attempt_leases"("attempt_id", "expires_at");

-- CreateIndex
CREATE INDEX "transaction_events_attempt_id_created_at_idx" ON "transaction_events"("attempt_id", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "receipts_attempt_id_key" ON "receipts"("attempt_id");

-- CreateIndex
CREATE UNIQUE INDEX "receipts_tx_hash_key" ON "receipts"("tx_hash");

-- CreateIndex
CREATE INDEX "receipts_recipient_public_key_idx" ON "receipts"("recipient_public_key");

-- CreateIndex
CREATE INDEX "receipts_balance_id_idx" ON "receipts"("balance_id");

-- CreateIndex
CREATE UNIQUE INDEX "reconciliation_jobs_attempt_id_key" ON "reconciliation_jobs"("attempt_id");

-- CreateIndex
CREATE INDEX "reconciliation_jobs_status_next_run_at_idx" ON "reconciliation_jobs"("status", "next_run_at");

-- CreateIndex
CREATE INDEX "audit_logs_resource_type_resource_id_idx" ON "audit_logs"("resource_type", "resource_id");

-- CreateIndex
CREATE INDEX "audit_logs_created_at_idx" ON "audit_logs"("created_at");

-- AddForeignKey
ALTER TABLE "provider_inventories" ADD CONSTRAINT "provider_inventories_provider_id_fkey" FOREIGN KEY ("provider_id") REFERENCES "providers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "eligibility_results" ADD CONSTRAINT "eligibility_results_claim_snapshot_id_fkey" FOREIGN KEY ("claim_snapshot_id") REFERENCES "claim_snapshots"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "quotes" ADD CONSTRAINT "quotes_provider_id_fkey" FOREIGN KEY ("provider_id") REFERENCES "providers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "attempts" ADD CONSTRAINT "attempts_quote_id_fkey" FOREIGN KEY ("quote_id") REFERENCES "quotes"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "idempotency_records" ADD CONSTRAINT "idempotency_records_attempt_id_fkey" FOREIGN KEY ("attempt_id") REFERENCES "attempts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "attempt_leases" ADD CONSTRAINT "attempt_leases_attempt_id_fkey" FOREIGN KEY ("attempt_id") REFERENCES "attempts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "transaction_events" ADD CONSTRAINT "transaction_events_attempt_id_fkey" FOREIGN KEY ("attempt_id") REFERENCES "attempts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "receipts" ADD CONSTRAINT "receipts_attempt_id_fkey" FOREIGN KEY ("attempt_id") REFERENCES "attempts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "reconciliation_jobs" ADD CONSTRAINT "reconciliation_jobs_attempt_id_fkey" FOREIGN KEY ("attempt_id") REFERENCES "attempts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

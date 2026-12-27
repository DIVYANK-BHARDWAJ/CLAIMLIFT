-- CreateTable
CREATE TABLE "asset_registry" (
    "id" TEXT NOT NULL,
    "network" TEXT NOT NULL DEFAULT 'TESTNET',
    "asset_type" TEXT NOT NULL,
    "asset_code" TEXT NOT NULL,
    "asset_issuer" TEXT,
    "verification_status" TEXT NOT NULL DEFAULT 'UNVERIFIED',
    "risk_classification" TEXT NOT NULL DEFAULT 'MEDIUM',
    "support_status" TEXT NOT NULL DEFAULT 'UNSUPPORTED_ASSET',
    "auth_required" BOOLEAN NOT NULL DEFAULT false,
    "auth_revocable" BOOLEAN NOT NULL DEFAULT false,
    "auth_clawback_enabled" BOOLEAN NOT NULL DEFAULT false,
    "pricing_source" TEXT NOT NULL DEFAULT 'NONE',
    "reference_price_in_xlm_stroops" BIGINT,
    "last_verified_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "asset_registry_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "provider_asset_supports" (
    "id" TEXT NOT NULL,
    "provider_id" TEXT NOT NULL,
    "asset_id" TEXT NOT NULL,
    "compensation_mode" TEXT NOT NULL DEFAULT 'FIXED_STROOPS',
    "min_compensation_stroops" BIGINT NOT NULL,
    "max_exposure_stroops" BIGINT NOT NULL,
    "max_single_funding_stroops" BIGINT NOT NULL DEFAULT 10000000,
    "daily_funding_cap_stroops" BIGINT NOT NULL DEFAULT 500000000,
    "daily_funded_stroops" BIGINT NOT NULL DEFAULT 0,
    "trustline_status" TEXT NOT NULL DEFAULT 'MISSING',
    "trustline_authorized" BOOLEAN NOT NULL DEFAULT false,
    "trustline_limit_stroops" BIGINT,
    "enabled" BOOLEAN NOT NULL DEFAULT false,
    "last_on_chain_verified_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "provider_asset_supports_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "demo_claim_grants" (
    "id" TEXT NOT NULL,
    "recipient_public_key" TEXT NOT NULL,
    "ip_hash" TEXT NOT NULL,
    "network" TEXT NOT NULL DEFAULT 'TESTNET',
    "asset_code" TEXT NOT NULL,
    "asset_issuer" TEXT NOT NULL,
    "balance_id" TEXT NOT NULL,
    "tx_hash" TEXT NOT NULL,
    "amount_stroops" BIGINT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'CREATED',
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "demo_claim_grants_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "asset_registry_network_support_status_idx" ON "asset_registry"("network", "support_status");

-- CreateIndex
CREATE UNIQUE INDEX "asset_registry_network_asset_code_asset_issuer_key" ON "asset_registry"("network", "asset_code", "asset_issuer");

-- CreateIndex
CREATE INDEX "provider_asset_supports_provider_id_enabled_idx" ON "provider_asset_supports"("provider_id", "enabled");

-- CreateIndex
CREATE UNIQUE INDEX "provider_asset_supports_provider_id_asset_id_key" ON "provider_asset_supports"("provider_id", "asset_id");

-- CreateIndex
CREATE UNIQUE INDEX "demo_claim_grants_balance_id_key" ON "demo_claim_grants"("balance_id");

-- CreateIndex
CREATE UNIQUE INDEX "demo_claim_grants_tx_hash_key" ON "demo_claim_grants"("tx_hash");

-- CreateIndex
CREATE INDEX "demo_claim_grants_recipient_public_key_created_at_idx" ON "demo_claim_grants"("recipient_public_key", "created_at");

-- CreateIndex
CREATE INDEX "demo_claim_grants_ip_hash_created_at_idx" ON "demo_claim_grants"("ip_hash", "created_at");

-- CreateIndex
CREATE INDEX "demo_claim_grants_created_at_idx" ON "demo_claim_grants"("created_at");

-- AddForeignKey
ALTER TABLE "provider_asset_supports" ADD CONSTRAINT "provider_asset_supports_provider_id_fkey" FOREIGN KEY ("provider_id") REFERENCES "providers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "provider_asset_supports" ADD CONSTRAINT "provider_asset_supports_asset_id_fkey" FOREIGN KEY ("asset_id") REFERENCES "asset_registry"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

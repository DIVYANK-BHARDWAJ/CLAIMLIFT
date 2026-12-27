-- AlterTable
ALTER TABLE "attempts" ADD COLUMN     "recovery_route" TEXT NOT NULL DEFAULT 'PROVIDER_FUNDED_XLM',
ALTER COLUMN "quote_id" DROP NOT NULL;

-- AlterTable
ALTER TABLE "inventory_reservations" ADD COLUMN     "asset_support_id" TEXT;

-- AlterTable
ALTER TABLE "provider_asset_supports" ADD COLUMN     "active_exposure_stroops" BIGINT NOT NULL DEFAULT 0,
ADD COLUMN     "daily_window_start_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

-- AlterTable
ALTER TABLE "receipts" ADD COLUMN     "recovery_route" TEXT NOT NULL DEFAULT 'PROVIDER_FUNDED_XLM',
ALTER COLUMN "quote_id" DROP NOT NULL,
ALTER COLUMN "provider_public_key" DROP NOT NULL;

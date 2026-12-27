-- Backfill asset_support_id on existing inventory_reservations from quotes + asset_registry + provider_asset_supports
UPDATE "inventory_reservations" AS ir
SET "asset_support_id" = pas."id"
FROM "quotes" AS q
JOIN "asset_registry" AS ar
  ON ar."network" = q."network"
 AND ar."asset_code" = q."asset_code"
 AND ar."asset_issuer" = q."asset_issuer"
JOIN "provider_asset_supports" AS pas
  ON pas."provider_id" = q."provider_id"
 AND pas."asset_id" = ar."id"
WHERE ir."quote_id" = q."id"
  AND ir."asset_support_id" IS NULL;

-- Backfill active_exposure_stroops from currently RESERVED reservations so existing exposure is preserved
UPDATE "provider_asset_supports" AS pas
SET "active_exposure_stroops" = COALESCE((
  SELECT SUM(ir."amount_stroops")
  FROM "inventory_reservations" AS ir
  WHERE ir."asset_support_id" = pas."id"
    AND ir."status" = 'RESERVED'
), 0);

-- Index for fast lookup of reservations by asset_support_id
CREATE INDEX IF NOT EXISTS "inventory_reservations_asset_support_id_idx"
  ON "inventory_reservations"("asset_support_id");

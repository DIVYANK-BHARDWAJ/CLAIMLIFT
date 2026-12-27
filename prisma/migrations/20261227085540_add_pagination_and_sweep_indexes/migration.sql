-- CreateIndex
CREATE INDEX "attempts_recipient_public_key_updated_at_id_idx" ON "attempts"("recipient_public_key", "updated_at", "id");

-- CreateIndex
CREATE INDEX "quotes_status_expires_at_idx" ON "quotes"("status", "expires_at");

-- CreateIndex
CREATE INDEX "receipts_verified_at_id_idx" ON "receipts"("verified_at", "id");

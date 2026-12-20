ALTER TABLE "Batch" ADD COLUMN "soldAt" TIMESTAMP(3), ADD COLUMN "discardedAt" TIMESTAMP(3);
-- Legacy rows have no separate transaction date; preserve their previous reporting date.
UPDATE "Batch" SET "soldAt" = "updatedAt" WHERE "status" = 'SOLD';
UPDATE "Batch" SET "discardedAt" = "updatedAt" WHERE "status" = 'DISCARDED';
CREATE INDEX "Batch_coopId_receivedAt_idx" ON "Batch" ("coopId", "receivedAt");
CREATE INDEX "Batch_coopId_soldAt_idx" ON "Batch" ("coopId", "soldAt");
CREATE INDEX "Batch_coopId_discardedAt_idx" ON "Batch" ("coopId", "discardedAt");

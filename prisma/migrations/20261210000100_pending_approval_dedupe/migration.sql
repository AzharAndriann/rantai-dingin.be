-- Concurrent agent runs may never create duplicate pending proposals.
CREATE UNIQUE INDEX "Approval_coopId_dedupeKey_pending_key"
ON "Approval" ("coopId", "dedupeKey")
WHERE "status" = 'PENDING' AND "dedupeKey" IS NOT NULL;

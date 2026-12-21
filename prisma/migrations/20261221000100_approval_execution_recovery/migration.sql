ALTER TABLE "Approval"
    ADD COLUMN "executionToken" TEXT,
    ADD COLUMN "executionLeaseUntil" TIMESTAMP(3),
    ADD COLUMN "recoveredAt" TIMESTAMP(3),
    ADD COLUMN "recoveryReason" TEXT;

CREATE INDEX "Approval_status_executionLeaseUntil_idx" ON "Approval"("status", "executionLeaseUntil");

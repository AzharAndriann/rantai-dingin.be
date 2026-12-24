ALTER TABLE "Notification"
ADD COLUMN "scheduledFor" TIMESTAMP(3),
ADD COLUMN "deliveryStartedAt" TIMESTAMP(3),
ADD COLUMN "testDeviceId" TEXT,
ADD COLUMN "testRequestKey" TEXT;

CREATE UNIQUE INDEX "Notification_testRequestKey_key" ON "Notification"("testRequestKey");
CREATE INDEX "Notification_deliveryStatus_scheduledFor_idx" ON "Notification"("deliveryStatus", "scheduledFor");

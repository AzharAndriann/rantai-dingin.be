CREATE TABLE "MarketPrice" (
    "id" TEXT NOT NULL,
    "source" TEXT NOT NULL,
    "sourceRecordId" TEXT NOT NULL,
    "speciesName" TEXT NOT NULL,
    "speciesKey" TEXT NOT NULL,
    "port" TEXT NOT NULL,
    "province" TEXT NOT NULL,
    "regency" TEXT NOT NULL,
    "dataDate" DATE NOT NULL,
    "pricePerKg" DECIMAL(18,2) NOT NULL,
    "volumeKg" DECIMAL(20,2) NOT NULL,
    "retrievedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "MarketPrice_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "MarketPrice_source_sourceRecordId_dataDate_key"
    ON "MarketPrice"("source", "sourceRecordId", "dataDate");
CREATE INDEX "MarketPrice_source_dataDate_speciesKey_idx"
    ON "MarketPrice"("source", "dataDate", "speciesKey");

CREATE TABLE "MarketPriceSync" (
    "id" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'IDLE',
    "lastAttemptAt" TIMESTAMP(3),
    "lastSuccessAt" TIMESTAMP(3),
    "dataDate" DATE,
    "recordCount" INTEGER NOT NULL DEFAULT 0,
    "error" TEXT,
    "runToken" TEXT,
    "leaseUntil" TIMESTAMP(3),
    CONSTRAINT "MarketPriceSync_pkey" PRIMARY KEY ("id")
);

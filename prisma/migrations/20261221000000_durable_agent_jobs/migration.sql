CREATE TYPE "AgentJobStatus" AS ENUM ('QUEUED', 'RUNNING', 'COMPLETED', 'FAILED', 'CANCELLED');
CREATE TYPE "AgentJobKind" AS ENUM ('CHAT', 'SYSTEM');

CREATE TABLE "AgentJob" (
    "id" TEXT NOT NULL,
    "coopId" TEXT NOT NULL,
    "requesterId" TEXT,
    "kind" "AgentJobKind" NOT NULL,
    "trigger" TEXT NOT NULL,
    "prompt" TEXT NOT NULL,
    "history" JSONB NOT NULL,
    "idempotencyKey" TEXT,
    "status" "AgentJobStatus" NOT NULL DEFAULT 'QUEUED',
    "workerId" TEXT,
    "result" JSONB,
    "error" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "startedAt" TIMESTAMP(3),
    "finishedAt" TIMESTAMP(3),
    CONSTRAINT "AgentJob_pkey" PRIMARY KEY ("id")
);

ALTER TABLE "AgentRun" ADD COLUMN "jobId" TEXT;
ALTER TABLE "ChatMessage" ADD COLUMN "jobId" TEXT;

CREATE UNIQUE INDEX "AgentRun_jobId_key" ON "AgentRun"("jobId");
CREATE UNIQUE INDEX "ChatMessage_jobId_key" ON "ChatMessage"("jobId");
CREATE UNIQUE INDEX "AgentJob_coopId_requesterId_idempotencyKey_key" ON "AgentJob"("coopId", "requesterId", "idempotencyKey");
CREATE INDEX "AgentJob_status_createdAt_idx" ON "AgentJob"("status", "createdAt");
CREATE INDEX "AgentJob_coopId_createdAt_idx" ON "AgentJob"("coopId", "createdAt");

ALTER TABLE "AgentJob" ADD CONSTRAINT "AgentJob_coopId_fkey" FOREIGN KEY ("coopId") REFERENCES "Cooperative"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "AgentJob" ADD CONSTRAINT "AgentJob_requesterId_fkey" FOREIGN KEY ("requesterId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "AgentRun" ADD CONSTRAINT "AgentRun_jobId_fkey" FOREIGN KEY ("jobId") REFERENCES "AgentJob"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "ChatMessage" ADD CONSTRAINT "ChatMessage_jobId_fkey" FOREIGN KEY ("jobId") REFERENCES "AgentJob"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Preserve execution/audit records without restoring a cleared conversation.
ALTER TABLE "AgentJob" ADD COLUMN "chatArchived" BOOLEAN NOT NULL DEFAULT false;

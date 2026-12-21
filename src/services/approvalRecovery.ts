import { Prisma } from '@prisma/client';
import { prisma } from '../db';
import { publish } from '../lib/sse';
import { writeLog } from './activityLog';

const reason =
  'Eksekusi persetujuan terputus atau melewati batas waktu. Tinjau log dan data terkini; buat usulan baru bila masih diperlukan.';

export async function recoverInterruptedApprovals(coopId?: string) {
  const recovered = await prisma.$transaction(
    async (tx) => {
      // The execution transaction locks its approval before touching stock/offers.
      // Recovery skips those locks and never executes a tool or resets to PENDING.
      const candidates = await tx.$queryRaw<
        { id: string; coopId: string; toolName: string; batchId: string | null }[]
      >(Prisma.sql`
      SELECT id, "coopId", "toolName", "batchId" FROM "Approval"
      WHERE status = 'APPROVED'
        AND (
          "executionLeaseUntil" <= CURRENT_TIMESTAMP OR
          ("executionLeaseUntil" IS NULL AND COALESCE("decidedAt", "createdAt") < CURRENT_TIMESTAMP - INTERVAL '2 minutes')
        )
        ${coopId ? Prisma.sql`AND "coopId" = ${coopId}` : Prisma.empty}
      ORDER BY "decidedAt" ASC NULLS FIRST, id
      LIMIT 100 FOR UPDATE SKIP LOCKED
    `);
      for (const approval of candidates) {
        await tx.approval.update({
          where: { id: approval.id },
          data: {
            status: 'FAILED',
            result: { error: reason, recovered: true },
            executionToken: null,
            executionLeaseUntil: null,
            recoveredAt: new Date(),
            recoveryReason: reason,
          },
        });
        await writeLog(
          { coopId: approval.coopId, actorType: 'SYSTEM' },
          'approval_recovered',
          {
            toolName: approval.toolName,
            batchId: approval.batchId ?? undefined,
            output: { approvalId: approval.id, status: 'FAILED' },
            reason,
          },
          tx,
        );
      }
      return candidates;
    },
    { timeout: 15000 },
  );
  for (const approval of recovered)
    publish(approval.coopId, 'approval.failed', { id: approval.id, recovered: true });
  return { recovered: recovered.map((approval) => approval.id) };
}

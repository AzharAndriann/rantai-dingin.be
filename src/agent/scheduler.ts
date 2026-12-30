import cron from 'node-cron';
import type { FastifyBaseLogger } from 'fastify';
import { prisma } from '../db';
import { env } from '../env';
import { refreshCooperative } from '../services/shelfLife';
import { buildReport } from '../services/reports';
import { writeLog } from '../services/activityLog';
import { notify } from '../services/notify';
import { enqueueAgent } from './queue';
import { recoverInterruptedApprovals } from '../services/approvalRecovery';
import { startMarketPriceSchedule } from '../services/marketPriceSync';
import {
  sendTemperatureReminders,
  TEMPERATURE_REMINDER_CRON,
} from '../services/temperatureReminders';

export function startScheduler(logger: FastifyBaseLogger) {
  const stopMarketPrices = startMarketPriceSchedule(logger);
  const schedule = (expression: string, work: () => Promise<void>) =>
    cron.schedule(
      expression,
      async () => {
        try {
          await work();
        } catch (error) {
          logger.error(error, 'Scheduled job failed');
        }
      },
      { timezone: 'Asia/Jakarta', noOverlap: true },
    );
  const eachCoop = async (work: (coopId: string) => Promise<void>) => {
    const coops = await prisma.cooperative.findMany({ select: { id: true } });
    for (const coop of coops) await work(coop.id);
  };
  const tasks = [
    schedule('* * * * *', async () => {
      await recoverInterruptedApprovals();
    }),
    schedule('0 * * * *', () => eachCoop(refreshCooperative)),
    schedule(TEMPERATURE_REMINDER_CRON, () => sendTemperatureReminders(logger)),
    schedule('0 7 * * *', () =>
      eachCoop(async (coopId) => {
        await enqueueAgent(
          coopId,
          'morning_priority',
          'Hitung ulang umur simpan dan susun prioritas penjualan hari ini.',
        );
      }),
    ),
    schedule('0 17 * * *', () =>
      eachCoop(async (coopId) => {
        const report = await buildReport(coopId);
        await writeLog({ coopId, actorType: 'SYSTEM' }, 'daily_report', { output: report });
        await notify(
          coopId,
          'Laporan harian SegarLaut',
          `Stok aktif ${report.stockKg} kg, ${report.pendingApprovals} usulan menunggu.`,
        );
      }),
    ),
    schedule('*/5 * * * *', async () => {
      const cutoff = new Date(Date.now() - env.APPROVAL_ESCALATE_MINUTES * 60000);
      const pending = await prisma.approval.findMany({
        where: { status: 'PENDING', escalatedAt: null, createdAt: { lte: cutoff } },
      });
      for (const approval of pending) {
        const ctx = { coopId: approval.coopId, actorType: 'SYSTEM' as const };
        const claimed = await prisma.$transaction(async (tx) => {
          const result = await tx.approval.updateMany({
            where: { id: approval.id, status: 'PENDING', escalatedAt: null },
            data: { escalatedAt: new Date() },
          });
          if (result.count)
            await writeLog(ctx, 'approval_escalated', { output: { approvalId: approval.id } }, tx);
          return result.count;
        });
        if (claimed) await notify(approval.coopId, 'Persetujuan menunggu', approval.action);
      }
    }),
  ];
  return async () => {
    await Promise.all([...tasks.map((task) => task.destroy()), stopMarketPrices()]);
  };
}

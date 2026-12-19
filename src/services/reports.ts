import { prisma } from '../db';
import { DAY_MS, jakartaDate, jakartaMidnight, validateTimeRange } from '../lib/time';

function emptyTotals() {
  return {
    receivedBatches: 0,
    receivedKg: 0,
    soldBatches: 0,
    soldKg: 0,
    revenueRp: 0,
    discardedBatches: 0,
    discardedKg: 0,
    temperatureIncidents: 0,
  };
}

export async function buildPeriodReport(coopId: string, from: string, to: string) {
  const start = jakartaMidnight(from);
  const until = new Date(jakartaMidnight(to).getTime() + DAY_MS);
  validateTimeRange(start, until, 93);
  const asOf = new Date();
  return prisma.$transaction(
    async (tx) => {
      const [batches, incidents, stock, pendingApprovals, rooms] = await Promise.all([
        tx.batch.findMany({
          where: {
            coopId,
            OR: [
              { receivedAt: { gte: start, lt: until } },
              { status: { in: ['SOLD', 'DISCARDED'] }, updatedAt: { gte: start, lt: until } },
            ],
          },
          select: {
            receivedAt: true,
            updatedAt: true,
            weightKg: true,
            status: true,
            soldPricePerKg: true,
          },
        }),
        tx.activityLog.findMany({
          where: {
            coopId,
            action: 'room_status_changed',
            createdAt: { gte: start, lt: until },
            output: { path: ['status'], equals: 'RED' },
          },
          select: { createdAt: true },
        }),
        tx.batch.aggregate({
          where: { coopId, status: 'IN_STORAGE' },
          _count: { _all: true },
          _sum: { weightKg: true },
        }),
        tx.approval.count({ where: { coopId, status: 'PENDING' } }),
        tx.room.findMany({
          where: { coopId },
          select: { id: true, name: true, status: true },
          orderBy: { name: 'asc' },
        }),
      ]);
      const byDate = new Map<string, ReturnType<typeof emptyTotals> & { date: string }>();
      for (let time = start.getTime(); time < until.getTime(); time += DAY_MS) {
        const date = jakartaDate(new Date(time));
        byDate.set(date, { date, ...emptyTotals() });
      }
      for (const batch of batches) {
        const received = byDate.get(jakartaDate(batch.receivedAt));
        if (received) {
          received.receivedBatches++;
          received.receivedKg += batch.weightKg;
        }
        const exited = byDate.get(jakartaDate(batch.updatedAt));
        if (!exited) continue;
        if (batch.status === 'SOLD') {
          exited.soldBatches++;
          exited.soldKg += batch.weightKg;
          exited.revenueRp += batch.weightKg * (batch.soldPricePerKg ?? 0);
        } else if (batch.status === 'DISCARDED') {
          exited.discardedBatches++;
          exited.discardedKg += batch.weightKg;
        }
      }
      for (const incident of incidents) {
        const day = byDate.get(jakartaDate(incident.createdAt));
        if (day) day.temperatureIncidents++;
      }
      const daily = [...byDate.values()];
      const totals = emptyTotals();
      for (const day of daily) {
        totals.receivedBatches += day.receivedBatches;
        totals.receivedKg += day.receivedKg;
        totals.soldBatches += day.soldBatches;
        totals.soldKg += day.soldKg;
        totals.revenueRp += day.revenueRp;
        totals.discardedBatches += day.discardedBatches;
        totals.discardedKg += day.discardedKg;
        totals.temperatureIncidents += day.temperatureIncidents;
      }
      return {
        from,
        to,
        timezone: 'Asia/Jakarta',
        daily,
        totals,
        currentInventory: {
          asOf,
          activeBatches: stock._count._all,
          stockKg: stock._sum.weightKg ?? 0,
          pendingApprovals,
          rooms,
        },
        note: 'Tanggal stok keluar menggunakan updated_at batch. Kejadian suhu dihitung saat status ruang berubah menjadi RED. Stok saat ini bukan saldo historis. Parameter umur simpan dan harga referensi masih merupakan data demo.',
      };
    },
    { isolationLevel: 'RepeatableRead' },
  );
}

// Keep the existing agent/scheduler daily-report interface compatible.
export async function buildReport(coopId: string, now = new Date()) {
  const date = jakartaDate(now);
  const period = await buildPeriodReport(coopId, date, date);
  return {
    date,
    timezone: period.timezone,
    activeBatches: period.currentInventory.activeBatches,
    stockKg: period.currentInventory.stockKg,
    soldKgToday: period.totals.soldKg,
    revenueRpToday: period.totals.revenueRp,
    pendingApprovals: period.currentInventory.pendingApprovals,
    rooms: period.currentInventory.rooms,
    receivedKgToday: period.totals.receivedKg,
    discardedKgToday: period.totals.discardedKg,
    temperatureIncidentsToday: period.totals.temperatureIncidents,
    note: period.note,
  };
}

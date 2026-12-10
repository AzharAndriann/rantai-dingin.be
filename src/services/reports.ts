import { prisma } from '../db';

export async function buildReport(coopId: string, now = new Date()) {
  // Jakarta's calendar day, independent of the server's local timezone.
  const date = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Jakarta',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now);
  const since = new Date(`${date}T00:00:00+07:00`);
  const until = new Date(since.getTime() + 86400000);
  const [batches, approvals, rooms] = await Promise.all([
    prisma.batch.findMany({ where: { coopId } }),
    prisma.approval.count({ where: { coopId, status: 'PENDING' } }),
    prisma.room.findMany({ where: { coopId }, select: { id: true, name: true, status: true } }),
  ]);
  const stock = batches.filter((b) => b.status === 'IN_STORAGE');
  const soldToday = batches.filter(
    (b) => b.status === 'SOLD' && b.updatedAt >= since && b.updatedAt < until,
  );
  return {
    date,
    timezone: 'Asia/Jakarta',
    activeBatches: stock.length,
    stockKg: stock.reduce((sum, b) => sum + b.weightKg, 0),
    soldKgToday: soldToday.reduce((sum, b) => sum + b.weightKg, 0),
    revenueRpToday: soldToday.reduce((sum, b) => sum + b.weightKg * (b.soldPricePerKg ?? 0), 0),
    pendingApprovals: approvals,
    rooms,
    note: 'Estimasi umur simpan dan harga referensi memakai parameter demo yang belum divalidasi.',
  };
}

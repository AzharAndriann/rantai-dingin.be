import { prisma } from '../db';

export async function buildDashboard(coopId: string) {
  const generatedAt = new Date();
  return prisma.$transaction(
    async (tx) => {
      const [rooms, stock, pendingApprovals, unestimatedBatches, groups, topRiskBatches] =
        await Promise.all([
          tx.room.findMany({
            where: { coopId },
            include: { readings: { orderBy: { recordedAt: 'desc' }, take: 1 } },
            orderBy: { name: 'asc' },
          }),
          tx.batch.aggregate({
            where: { coopId, status: 'IN_STORAGE' },
            _count: { _all: true },
            _sum: { weightKg: true },
          }),
          tx.approval.count({ where: { coopId, status: 'PENDING' } }),
          tx.batch.count({ where: { coopId, status: 'IN_STORAGE', remainingHours: null } }),
          tx.batch.groupBy({
            by: ['speciesId'],
            where: { coopId, status: 'IN_STORAGE' },
            _count: { _all: true },
            _sum: { weightKg: true },
          }),
          tx.batch.findMany({
            where: { coopId, status: 'IN_STORAGE', remainingHours: { not: null } },
            take: 5,
            orderBy: [{ remainingHours: 'asc' }, { receivedAt: 'asc' }, { id: 'asc' }],
            include: { species: true, room: true },
          }),
        ]);
      const species = await tx.fishSpecies.findMany({
        where: { id: { in: groups.map((group) => group.speciesId) } },
      });
      const names = new Map(species.map((item) => [item.id, item.name]));
      return {
        generatedAt,
        timezone: 'Asia/Jakarta',
        summary: {
          activeBatches: stock._count._all,
          stockKg: stock._sum.weightKg ?? 0,
          pendingApprovals,
          unestimatedBatches,
          roomStatusCounts: {
            green: rooms.filter((room) => room.status === 'GREEN').length,
            yellow: rooms.filter((room) => room.status === 'YELLOW').length,
            red: rooms.filter((room) => room.status === 'RED').length,
          },
        },
        stockBySpecies: groups
          .map((group) => ({
            speciesId: group.speciesId,
            speciesName: names.get(group.speciesId) ?? group.speciesId,
            batchCount: group._count._all,
            weightKg: group._sum.weightKg ?? 0,
          }))
          .sort((a, b) => a.speciesName.localeCompare(b.speciesName)),
        rooms: rooms.map((room) => {
          const latestReading = room.readings[0] ?? null;
          return {
            ...room,
            latestReading,
            readingStale:
              !latestReading ||
              generatedAt.getTime() - latestReading.recordedAt.getTime() > 15 * 60000,
          };
        }),
        topRiskBatches,
        note: 'Urutan risiko memakai estimasi umur simpan terakhir yang tersimpan. Parameter umur simpan masih merupakan data demo.',
      };
    },
    { isolationLevel: 'RepeatableRead' },
  );
}

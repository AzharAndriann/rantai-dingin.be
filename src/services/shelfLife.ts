import { prisma } from '../db';
import { required } from '../lib/errors';

export type ShelfLifeInput = {
  receivedAt: Date;
  baseShelfLifeHours: number;
  qualityFactor: number;
  maxSafeTempC: number;
  accelerationPerDegC: number;
  readings: { recordedAt: Date; tempC: number }[];
};

// Demo model only: parameters require validation by food science specialists.
export function calculateShelfLife(input: ShelfLifeInput, now = new Date()) {
  const start = input.receivedAt.getTime();
  const end = Math.max(start, now.getTime());
  const sorted = input.readings
    .filter((r) => r.recordedAt.getTime() <= end)
    .toSorted((a, b) => a.recordedAt.getTime() - b.recordedAt.getTime());
  let penalty = 0;
  let coveredMs = 0;
  for (let i = 0; i < sorted.length; i++) {
    const reading = sorted[i]!;
    const from = Math.max(start, reading.recordedAt.getTime());
    const until = Math.min(end, sorted[i + 1]?.recordedAt.getTime() ?? end);
    const duration = Math.max(0, until - from);
    coveredMs += duration;
    penalty +=
      (duration / 3_600_000) *
      Math.max(0, reading.tempC - input.maxSafeTempC) *
      input.accelerationPerDegC;
  }
  const ageHours = (end - start) / 3_600_000;
  const remainingHours = Math.max(
    0,
    input.baseShelfLifeHours * input.qualityFactor - ageHours - penalty,
  );
  const fresh = sorted.at(-1) && end - sorted.at(-1)!.recordedAt.getTime() <= 15 * 60_000;
  const coverage = end === start ? 1 : coveredMs / (end - start);
  const confidence = !fresh || coverage < 0.9 ? 'LOW' : 'MEDIUM';
  return {
    remainingHours: Math.round(remainingHours * 100) / 100,
    confidence,
    penaltyHours: penalty,
  } as const;
}

export async function refreshBatch(coopId: string, batchId: string) {
  const batch = required(
    await prisma.batch.findFirst({ where: { id: batchId, coopId }, include: { species: true } }),
  );
  if (batch.status !== 'IN_STORAGE') return batch;
  const previous = await prisma.temperatureReading.findFirst({
    where: { roomId: batch.roomId, recordedAt: { lte: batch.receivedAt } },
    orderBy: { recordedAt: 'desc' },
  });
  const readings = await prisma.temperatureReading.findMany({
    where: { roomId: batch.roomId, recordedAt: { gt: batch.receivedAt } },
    orderBy: { recordedAt: 'asc' },
  });
  const result = calculateShelfLife({
    ...batch.species,
    receivedAt: batch.receivedAt,
    qualityFactor: batch.qualityFactor,
    readings: [...(previous ? [previous] : []), ...readings],
  });
  await prisma.batch.updateMany({
    where: { id: batch.id, coopId, status: 'IN_STORAGE' },
    data: { remainingHours: result.remainingHours, confidence: result.confidence },
  });
  return prisma.batch.findUniqueOrThrow({ where: { id: batch.id } });
}

export async function refreshCooperative(coopId: string) {
  const batches = await prisma.batch.findMany({
    where: { coopId, status: 'IN_STORAGE' },
    select: { id: true },
  });
  for (const batch of batches) await refreshBatch(coopId, batch.id);
}

import { z } from 'zod';
import { prisma } from '../db';
import { ApiError, required } from '../lib/errors';
import { batchInput } from '../routes/schemas';
import type { ToolContext } from '../agent/tools/types';
import { writeLog } from './activityLog';
import { verifyPhoto } from './storage';

export async function createBatch(data: z.infer<typeof batchInput>, ctx: ToolContext) {
  const db = ctx.db ?? prisma;
  required(
    await db.room.findFirst({ where: { id: data.roomId, coopId: ctx.coopId } }),
    'Ruang tidak ditemukan.',
  );
  required(
    await db.fishSpecies.findUnique({ where: { id: data.speciesId } }),
    'Spesies tidak ditemukan.',
  );
  if (data.receivedAt && new Date(data.receivedAt).getTime() > Date.now())
    throw new ApiError(400, 'Waktu masuk tidak boleh di masa depan.');
  if (data.photoKey && !data.photoKey.startsWith(`${ctx.coopId}/`))
    throw new ApiError(400, 'Kunci foto tidak valid.');
  const { photoKey, ...fields } = data;
  const metadata = photoKey ? await verifyPhoto(ctx.coopId, photoKey) : {};
  const batch = await db.batch.create({
    data: { ...fields, ...metadata, photoUrl: photoKey, coopId: ctx.coopId },
  });
  await writeLog(ctx, 'batch_created', { batchId: batch.id, input: data });
  return batch;
}

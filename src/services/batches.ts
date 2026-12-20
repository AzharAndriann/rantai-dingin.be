import { z } from 'zod';
import { prisma } from '../db';
import { ApiError, required } from '../lib/errors';
import { batchInput } from '../routes/schemas';
import type { ToolContext } from '../agent/tools/types';
import { writeLog } from './activityLog';
import { verifyPhoto } from './storage';
import type { Prisma } from '@prisma/client';
import { publish } from '../lib/sse';

export const batchEditSchema = z
  .strictObject({
    code: batchInput.shape.code.optional(),
    species_id: z.string().min(1).optional(),
    room_id: z.string().min(1).optional(),
    fisherman_name: batchInput.shape.fishermanName.optional(),
    weight_kg: batchInput.shape.weightKg.optional(),
    received_at: z.iso.datetime().optional(),
    photo_key: z.string().max(500).nullable().optional(),
  })
  .refine((body) => Object.keys(body).length > 0, 'Isi minimal satu field yang diubah.');

export async function editBatch(
  id: string,
  body: z.infer<typeof batchEditSchema>,
  ctx: ToolContext,
) {
  required(
    await prisma.batch.findFirst({ where: { id, coopId: ctx.coopId } }),
    'Batch tidak ditemukan.',
  );
  if (body.received_at && new Date(body.received_at).getTime() > Date.now())
    throw new ApiError(400, 'Waktu masuk tidak boleh di masa depan.');
  const photo = body.photo_key ? await verifyPhoto(ctx.coopId, body.photo_key) : {};
  const result = await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM "Batch" WHERE id = ${id} AND "coopId" = ${ctx.coopId} FOR UPDATE`;
    const batch = required(await tx.batch.findFirst({ where: { id, coopId: ctx.coopId } }));
    if (batch.status !== 'IN_STORAGE')
      throw new ApiError(409, 'Hanya batch dalam penyimpanan yang dapat diubah.');
    const offers = await tx.offer.findMany({
      where: { batchId: id },
      select: { id: true, status: true },
    });
    const pending = await tx.approval.count({
      where: {
        coopId: ctx.coopId,
        status: { in: ['PENDING', 'APPROVED'] },
        OR: [
          { batchId: id },
          { proposedParams: { path: ['batchId'], equals: id } },
          ...offers.map((offer) => ({ proposedParams: { path: ['offerId'], equals: offer.id } })),
        ],
      },
    });
    if (pending || offers.some((offer) => offer.status === 'DRAFT' || offer.status === 'SENT'))
      throw new ApiError(409, 'Selesaikan usulan atau penawaran aktif sebelum mengubah batch.');
    if (body.room_id)
      required(
        await tx.room.findFirst({ where: { id: body.room_id, coopId: ctx.coopId } }),
        'Ruang tidak ditemukan.',
      );
    if (body.species_id)
      required(
        await tx.fishSpecies.findUnique({ where: { id: body.species_id } }),
        'Spesies tidak ditemukan.',
      );
    const data: Prisma.BatchUpdateInput = {
      code: body.code,
      fishermanName: body.fisherman_name,
      weightKg: body.weight_kg,
      receivedAt: body.received_at,
      remainingHours: null,
      confidence: 'LOW',
      ...(body.room_id ? { room: { connect: { id: body.room_id } } } : {}),
      ...(body.species_id ? { species: { connect: { id: body.species_id } } } : {}),
    };
    if (body.photo_key !== undefined)
      Object.assign(data, {
        photoUrl: body.photo_key,
        photoMimeType: null,
        photoSizeBytes: null,
        photoEtag: null,
        ...photo,
        qualityScore: null,
        qualityReason: null,
        qualityFactor: 1,
      });
    const updated = await tx.batch.update({
      where: { id },
      data,
      include: { species: true, room: true },
    });
    await writeLog(ctx, 'batch_updated', { batchId: id, input: body }, tx);
    return updated;
  });
  publish(ctx.coopId, 'batch.updated', { id });
  return result;
}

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
  const persist = async (tx: Prisma.TransactionClient) => {
    const batch = await tx.batch.create({
      data: { ...fields, ...metadata, photoUrl: photoKey, coopId: ctx.coopId },
    });
    await writeLog(ctx, 'batch_created', { batchId: batch.id, input: data }, tx);
    return batch;
  };
  return ctx.db ? persist(ctx.db) : prisma.$transaction(persist);
}

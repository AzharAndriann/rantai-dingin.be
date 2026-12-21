import { z } from 'zod';
import { prisma } from '../db';
import { required } from '../lib/errors';
import type { ToolContext } from '../agent/tools/types';
import { writeLog } from './activityLog';

export const offerDraftInput = z.object({
  batchId: z.string().min(1),
  buyerId: z.string().min(1),
  pricePerKg: z.number().int().positive().max(100000000),
  message: z.string().trim().min(1).max(4000),
});

export async function createOfferDraft(input: z.infer<typeof offerDraftInput>, ctx: ToolContext) {
  const work = async (db: NonNullable<ToolContext['db']>) => {
    const batch = required(
      await db.batch.findFirst({
        where: { id: input.batchId, coopId: ctx.coopId, status: 'IN_STORAGE' },
      }),
      'Batch aktif tidak ditemukan.',
    );
    required(
      await db.buyer.findFirst({ where: { id: input.buyerId, coopId: ctx.coopId } }),
      'Pembeli tidak ditemukan.',
    );
    const offer = await db.offer.create({
      data: input,
      include: { buyer: true, emailDelivery: true },
    });
    await writeLog(
      ctx,
      'offer_drafted',
      { output: { offerId: offer.id, buyerId: offer.buyerId }, batchId: batch.id },
      db,
    );
    return offer;
  };
  return ctx.db ? work(ctx.db) : prisma.$transaction(work);
}

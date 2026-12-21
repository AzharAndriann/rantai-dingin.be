import type { ToolContext } from '../agent/tools/types';
import { ApiError, required } from '../lib/errors';
import { buyerEmail, emailSettings, offerEmail } from './email';
import { writeLog } from './activityLog';

export async function queueOfferEmail(offerId: string, ctx: ToolContext) {
  if (!ctx.db || !ctx.approvalId || !ctx.userId || ctx.actorType !== 'USER')
    throw new ApiError(403, 'Persetujuan pengelola diperlukan untuk mengirim email.');
  const db = ctx.db;
  required(
    await db.approval.findFirst({
      where: {
        id: ctx.approvalId,
        coopId: ctx.coopId,
        status: 'APPROVED',
        decidedById: ctx.userId,
        toolName: 'kirim_penawaran',
      },
    }),
    'Persetujuan pengiriman tidak ditemukan.',
  );
  const offer = required(
    await db.offer.findFirst({
      where: {
        id: offerId,
        status: 'DRAFT',
        batch: { coopId: ctx.coopId, status: 'IN_STORAGE' },
        buyer: { coopId: ctx.coopId },
      },
      include: {
        buyer: true,
        batch: { include: { species: true, coop: true } },
        emailDelivery: true,
      },
    }),
    'Draf penawaran aktif tidak ditemukan.',
  );
  if (offer.emailDelivery)
    throw new ApiError(409, 'Penawaran sudah memiliki pengiriman. Periksa status emailnya.');
  const settings = emailSettings();
  const recipient = buyerEmail(offer.buyer.channel, offer.buyer.contact);
  const content = offerEmail({
    cooperative: offer.batch.coop.name,
    buyer: offer.buyer.name,
    species: offer.batch.species.name,
    code: offer.batch.code,
    weightKg: offer.batch.weightKg,
    pricePerKg: offer.pricePerKg,
    message: offer.message,
  });
  const delivery = await db.emailDelivery.create({
    data: {
      coopId: ctx.coopId,
      offerId: offer.id,
      approvalId: ctx.approvalId,
      recipient,
      fromAddress: settings.from,
      replyTo: settings.replyTo,
      ...content,
    },
  });
  await writeLog(
    ctx,
    'offer_email_queued',
    { output: { offerId: offer.id, deliveryId: delivery.id }, batchId: offer.batchId },
    db,
  );
  return {
    offerId: offer.id,
    deliveryId: delivery.id,
    delivery: 'QUEUED',
    message: 'Email masuk antrean pengiriman setelah persetujuan.',
  };
}

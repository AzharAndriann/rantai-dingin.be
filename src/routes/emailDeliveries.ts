import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { prisma } from '../db';
import { apiResponse } from '../lib/apiResponse';
import { ApiError, required } from '../lib/errors';
import { listQuery, page, pageSchema, prismaPage } from '../lib/pagination';
import { publish } from '../lib/sse';
import { writeLog } from '../services/activityLog';
import { emailSettings } from '../services/email';
import { emailDeliverySchema } from './responses';
import { idParams, secure } from './schemas';

export const emailDeliveryRoutes: FastifyPluginAsyncZod = async (app) => {
  app.get(
    '/',
    {
      preHandler: app.onlyManager,
      schema: {
        tags: ['email-deliveries'],
        security: secure,
        querystring: listQuery,
        response: { 200: pageSchema(emailDeliverySchema) },
      },
    },
    async (request) => {
      const { search } = request.query;
      const { take, skip } = prismaPage(request.query);
      const status = (
        ['QUEUED', 'SENDING', 'ACCEPTED', 'FAILED', 'REVIEW_REQUIRED', 'CANCELLED'] as const
      ).find((value) => value === search?.toUpperCase());
      const where = {
        coopId: request.user.coopId,
        status,
        ...(search && !status
          ? {
              OR: [
                { subject: { contains: search, mode: 'insensitive' as const } },
                { recipient: { contains: search, mode: 'insensitive' as const } },
                { offerId: { contains: search, mode: 'insensitive' as const } },
              ],
            }
          : {}),
      };
      const [items, total] = await prisma.$transaction([
        prisma.emailDelivery.findMany({
          where,
          take,
          skip,
          orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        }),
        prisma.emailDelivery.count({ where }),
      ]);
      return apiResponse(pageSchema(emailDeliverySchema), page(items, total, request.query));
    },
  );
  app.get(
    '/:id',
    {
      preHandler: app.onlyManager,
      schema: {
        tags: ['email-deliveries'],
        security: secure,
        params: idParams,
        response: { 200: emailDeliverySchema },
      },
    },
    async (request) =>
      apiResponse(
        emailDeliverySchema,
        required(
          await prisma.emailDelivery.findFirst({
            where: { id: request.params.id, coopId: request.user.coopId },
          }),
        ),
      ),
  );

  for (const action of ['retry', 'cancel'] as const) {
    app.post(
      `/:id/${action}`,
      {
        preHandler: app.onlyManager,
        config: { rateLimit: { max: 10, timeWindow: '1 minute' } },
        schema: {
          tags: ['email-deliveries'],
          security: secure,
          params: idParams,
          response: { 200: emailDeliverySchema },
        },
      },
      async (request) => {
        if (action === 'retry') emailSettings();
        const item = await prisma.$transaction(async (tx) => {
          const locked = await tx.$queryRaw<{ id: string }[]>`
          SELECT id FROM "EmailDelivery" WHERE id = ${request.params.id} AND "coopId" = ${request.user.coopId} FOR UPDATE`;
          if (!locked.length) throw new ApiError(404, 'Pengiriman tidak ditemukan.');
          const delivery = await tx.emailDelivery.findUniqueOrThrow({
            where: { id: request.params.id },
            include: { approval: true, offer: { include: { batch: true } } },
          });
          if (delivery.uncertain)
            throw new ApiError(409, 'Status penerimaan belum pasti; periksa log Resend.');
          if (action === 'retry') {
            if (delivery.status !== 'FAILED' || delivery.attempts >= 5)
              throw new ApiError(
                409,
                'Hanya pengiriman FAILED yang masih memiliki sisa percobaan dapat diulang.',
              );
            if (
              delivery.firstAttemptAt &&
              Date.now() - delivery.firstAttemptAt.getTime() >= 23 * 60 * 60 * 1000
            )
              throw new ApiError(
                409,
                'Jendela percobaan habis; tinjau pengiriman sebelum membuat penawaran baru.',
              );
            if (
              delivery.approval.status !== 'EXECUTED' ||
              delivery.offer.status !== 'DRAFT' ||
              delivery.offer.batch.status !== 'IN_STORAGE'
            )
              throw new ApiError(409, 'Persetujuan, penawaran, atau stok sudah berubah.');
          } else if (delivery.status !== 'QUEUED') {
            throw new ApiError(
              409,
              'Hanya pengiriman QUEUED yang belum pernah diterima penyedia dapat dibatalkan.',
            );
          }
          const updated = await tx.emailDelivery.update({
            where: { id: delivery.id },
            data: {
              status: action === 'retry' ? 'QUEUED' : 'CANCELLED',
              nextAttemptAt: new Date(),
              error: null,
            },
          });
          await writeLog(
            { coopId: request.user.coopId, userId: request.user.sub, actorType: 'USER' },
            `offer_email_${action}_requested`,
            { output: { deliveryId: delivery.id, offerId: delivery.offerId } },
            tx,
          );
          return updated;
        });
        publish(item.coopId, 'offer.email_updated', {
          offerId: item.offerId,
          deliveryId: item.id,
          status: item.status,
        });
        return apiResponse(emailDeliverySchema, item);
      },
    );
  }
};

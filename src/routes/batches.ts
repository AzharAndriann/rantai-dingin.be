import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { prisma } from '../db';
import { createBatch } from '../services/batches';
import { refreshBatch } from '../services/shelfLife';
import { presignPhoto } from '../services/storage';
import { enqueueAgent } from '../agent/queue';
import { publish } from '../lib/sse';
import { batchInput, pagination, secure } from './schemas';

export const batchRoutes: FastifyPluginAsyncZod = async (app) => {
  app.get(
    '/',
    {
      preHandler: app.authenticate,
      schema: {
        tags: ['batches'],
        security: secure,
        querystring: pagination.extend({
          status: z.enum(['IN_STORAGE', 'SOLD', 'DISCARDED']).optional(),
        }),
      },
    },
    async (request) => {
      const { take, skip, status } = request.query;
      return prisma.batch.findMany({
        where: { coopId: request.user.coopId, status },
        take,
        skip,
        orderBy: [{ priorityRank: { sort: 'asc', nulls: 'last' } }, { receivedAt: 'asc' }],
        include: { species: true, room: true },
      });
    },
  );
  app.get(
    '/species',
    { preHandler: app.authenticate, schema: { tags: ['batches'], security: secure } },
    () => prisma.fishSpecies.findMany({ orderBy: { name: 'asc' } }),
  );
  app.post(
    '/photo-upload',
    {
      preHandler: app.authenticate,
      schema: {
        tags: ['batches'],
        security: secure,
        body: z.object({ mimeType: z.enum(['image/jpeg', 'image/png', 'image/webp']) }),
      },
    },
    (request) => presignPhoto(request.user.coopId, request.body.mimeType),
  );
  app.post(
    '/',
    {
      preHandler: app.authenticate,
      schema: { tags: ['batches'], security: secure, body: batchInput },
    },
    async (request, reply) => {
      const ctx = {
        coopId: request.user.coopId,
        userId: request.user.sub,
        actorType: 'USER' as const,
      };
      const batch = await createBatch(request.body, ctx);
      const refreshed = await refreshBatch(ctx.coopId, batch.id);
      publish(ctx.coopId, 'batch.created', { id: batch.id });
      enqueueAgent(
        ctx.coopId,
        'batch_created',
        `Batch ${batch.id} baru masuk. Evaluasi umur simpan dan prioritas penjualan.`,
      );
      return reply.code(201).send(refreshed);
    },
  );
};

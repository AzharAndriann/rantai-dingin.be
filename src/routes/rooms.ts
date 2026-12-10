import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { prisma } from '../db';
import { secure } from './schemas';

export const roomRoutes: FastifyPluginAsyncZod = async (app) => {
  app.get(
    '/',
    { preHandler: app.authenticate, schema: { tags: ['rooms'], security: secure } },
    async (request) => {
      return prisma.room.findMany({
        where: { coopId: request.user.coopId },
        include: { readings: { orderBy: { recordedAt: 'desc' }, take: 1 } },
        orderBy: { name: 'asc' },
      });
    },
  );
};

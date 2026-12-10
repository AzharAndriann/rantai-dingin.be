import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { prisma } from '../db';
import { pagination, secure } from './schemas';

export const activityRoutes: FastifyPluginAsyncZod = async (app) => {
  app.get(
    '/',
    {
      preHandler: app.onlyManager,
      schema: { tags: ['activity'], security: secure, querystring: pagination },
    },
    (request) =>
      prisma.activityLog.findMany({
        where: { coopId: request.user.coopId },
        take: request.query.take,
        skip: request.query.skip,
        orderBy: { createdAt: 'desc' },
      }),
  );
};

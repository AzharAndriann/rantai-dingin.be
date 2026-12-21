import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { prisma } from '../db';
import { apiResponse } from '../lib/apiResponse';
import { listQuery, pageSchema, listResult, prismaPage } from '../lib/pagination';
import { activitySchema } from './responses';
import { secure } from './schemas';

export const activityRoutes: FastifyPluginAsyncZod = async (app) => {
  app.get(
    '/',
    {
      preHandler: app.onlyManager,
      schema: {
        tags: ['activity'],
        security: secure,
        querystring: listQuery,
        response: { 200: pageSchema(activitySchema) },
      },
    },
    async (request, reply) => {
      const q = request.query;
      const { take, skip } = prismaPage(q);
      const where = {
        coopId: request.user.coopId,
        ...(q.search
          ? {
              OR: [
                { reason: { contains: q.search, mode: 'insensitive' as const } },
                { action: { contains: q.search, mode: 'insensitive' as const } },
                { toolName: { contains: q.search, mode: 'insensitive' as const } },
              ],
            }
          : {}),
      };
      const [items, total] = await prisma.$transaction([
        prisma.activityLog.findMany({
          where,
          take,
          skip,
          orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        }),
        prisma.activityLog.count({ where }),
      ]);
      return apiResponse(pageSchema(activitySchema), listResult(reply, items, total, q));
    },
  );
};

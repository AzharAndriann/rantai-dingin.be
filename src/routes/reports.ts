import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { prisma } from '../db';
import { buildReport } from '../services/reports';
import { pagination, secure } from './schemas';

export const reportRoutes: FastifyPluginAsyncZod = async (app) => {
  app.get(
    '/daily',
    { preHandler: app.onlyManager, schema: { tags: ['reports'], security: secure } },
    (request) => buildReport(request.user.coopId),
  );
  app.get(
    '/agent-runs',
    {
      preHandler: app.onlyManager,
      schema: { tags: ['reports'], security: secure, querystring: pagination },
    },
    (request) =>
      prisma.agentRun.findMany({
        where: { coopId: request.user.coopId },
        take: request.query.take,
        skip: request.query.skip,
        orderBy: { startedAt: 'desc' },
      }),
  );
};

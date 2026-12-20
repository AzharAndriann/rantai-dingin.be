import { z } from 'zod';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { prisma } from '../db';
import { apiResponse } from '../lib/apiResponse';
import { legacyListQuery, legacyListSchema, listResult } from '../lib/pagination';
import { validateTimeRange } from '../lib/time';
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
        querystring: legacyListQuery.extend({
          action: z.string().max(120).optional(),
          tool_name: z.string().max(120).optional(),
          actor_type: z.enum(['AGENT', 'USER', 'SYSTEM']).optional(),
          batch_id: z.string().optional(),
          room_id: z.string().optional(),
          from: z.iso.datetime({ offset: true }).optional(),
          to: z.iso.datetime({ offset: true }).optional(),
        }),
        response: { 200: legacyListSchema(activitySchema) },
      },
    },
    async (request, reply) => {
      const q = request.query;
      const from = q.from ? new Date(q.from) : undefined;
      const to = q.to ? new Date(q.to) : undefined;
      if (from && to) validateTimeRange(from, to, 93);
      const where = {
        coopId: request.user.coopId,
        action: q.action,
        toolName: q.tool_name,
        actorType: q.actor_type,
        batchId: q.batch_id,
        roomId: q.room_id,
        ...(from || to ? { createdAt: { gte: from, lt: to } } : {}),
        ...(q.search ? { reason: { contains: q.search, mode: 'insensitive' as const } } : {}),
      };
      const [items, total] = await prisma.$transaction([
        prisma.activityLog.findMany({
          where,
          take: q.take,
          skip: q.skip,
          orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        }),
        prisma.activityLog.count({ where }),
      ]);
      return apiResponse(legacyListSchema(activitySchema), listResult(reply, items, total, q));
    },
  );
};

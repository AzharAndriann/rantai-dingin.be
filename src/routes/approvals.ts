import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { prisma } from '../db';
import { approve, reject } from '../services/approvals';
import { idParams, pagination, secure } from './schemas';

export const approvalRoutes: FastifyPluginAsyncZod = async (app) => {
  app.get(
    '/',
    {
      preHandler: app.authenticate,
      schema: {
        tags: ['approvals'],
        security: secure,
        querystring: pagination.extend({
          status: z.enum(['PENDING', 'APPROVED', 'REJECTED', 'EXECUTED', 'FAILED']).optional(),
        }),
      },
    },
    (request) => {
      const { take, skip, status } = request.query;
      return prisma.approval.findMany({
        where: { coopId: request.user.coopId, status },
        take,
        skip,
        orderBy: [{ urgency: 'desc' }, { createdAt: 'desc' }],
      });
    },
  );
  app.post(
    '/:id/approve',
    {
      preHandler: app.onlyManager,
      schema: {
        tags: ['approvals'],
        security: secure,
        params: idParams,
        body: z
          .strictObject({
            edited_params: z
              .record(z.string().regex(/^[a-z][a-z0-9]*(?:_[a-z0-9]+)*$/), z.unknown())
              .optional(),
          })
          .default({}),
      },
    },
    (request) =>
      approve(request.params.id, request.user.coopId, request.user.sub, request.body.edited_params),
  );
  app.post(
    '/:id/reject',
    {
      preHandler: app.onlyManager,
      schema: {
        tags: ['approvals'],
        security: secure,
        params: idParams,
        body: z.object({ reason: z.string().min(3).max(2000) }),
      },
    },
    (request) =>
      reject(request.params.id, request.user.coopId, request.user.sub, request.body.reason),
  );
};

import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import type { Prisma } from '@prisma/client';
import type { Session } from '../auth/plugin';
import { prisma } from '../db';
import { apiResponse } from '../lib/apiResponse';
import { ApiError, required } from '../lib/errors';
import { listQuery, page, pageSchema, prismaPage } from '../lib/pagination';
import { idParams, secure } from './schemas';
import { agentJobSchema } from './responses';

export function visibleJobs(user: Session): Prisma.AgentJobWhereInput {
  return {
    coopId: user.coopId,
    OR: [{ kind: 'SYSTEM' }, { kind: 'CHAT', requesterId: user.sub, chatArchived: false }],
  };
}

// Prompts, model history, worker ownership and idempotency keys stay private.
export const jobSelect = {
  id: true,
  kind: true,
  trigger: true,
  status: true,
  requesterId: true,
  result: true,
  error: true,
  createdAt: true,
  startedAt: true,
  finishedAt: true,
  run: { select: { id: true } },
} satisfies Prisma.AgentJobSelect;

export const agentJobRoutes: FastifyPluginAsyncZod = async (app) => {
  app.get(
    '/',
    {
      preHandler: app.onlyManager,
      schema: {
        tags: ['agent-jobs'],
        security: secure,
        querystring: listQuery,
        response: { 200: pageSchema(agentJobSchema) },
      },
    },
    async (request) => {
      const { search } = request.query;
      const { take, skip } = prismaPage(request.query);
      const status = (['QUEUED', 'RUNNING', 'COMPLETED', 'FAILED', 'CANCELLED'] as const).find(
        (value) => value === search?.toUpperCase(),
      );
      const where = {
        ...visibleJobs(request.user),
        status,
        ...(search && !status
          ? { trigger: { contains: search, mode: 'insensitive' as const } }
          : {}),
      };
      const [items, total] = await prisma.$transaction([
        prisma.agentJob.findMany({
          where,
          select: jobSelect,
          take,
          skip,
          orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        }),
        prisma.agentJob.count({ where }),
      ]);
      return apiResponse(pageSchema(agentJobSchema), page(items, total, request.query));
    },
  );

  app.get(
    '/:id',
    {
      preHandler: app.onlyManager,
      schema: {
        tags: ['agent-jobs'],
        security: secure,
        params: idParams,
        response: { 200: agentJobSchema },
      },
    },
    async (request) =>
      apiResponse(
        agentJobSchema,
        required(
          await prisma.agentJob.findFirst({
            where: { ...visibleJobs(request.user), id: request.params.id },
            select: jobSelect,
          }),
        ),
      ),
  );

  app.post(
    '/:id/cancel',
    {
      preHandler: app.onlyManager,
      schema: {
        tags: ['agent-jobs'],
        security: secure,
        params: idParams,
        response: { 200: agentJobSchema },
      },
    },
    async (request) => {
      const where = { ...visibleJobs(request.user), id: request.params.id };
      const result = await prisma.$transaction(async (tx) => {
        const job = required(await tx.agentJob.findFirst({ where, select: jobSelect }));
        if (job.status === 'CANCELLED') return job;
        const claimed = await tx.agentJob.updateMany({
          where: { ...where, status: 'QUEUED' },
          data: { status: 'CANCELLED', finishedAt: new Date() },
        });
        if (!claimed.count)
          throw new ApiError(409, 'Hanya pekerjaan yang masih antre dapat dibatalkan.');
        return tx.agentJob.findUniqueOrThrow({ where: { id: job.id }, select: jobSelect });
      });
      return apiResponse(agentJobSchema, result);
    },
  );
};

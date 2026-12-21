import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import type { Content } from '@google/genai';
import { z } from 'zod';
import { prisma } from '../db';
import { env } from '../env';
import { requestAgent, waitForAgentJob } from '../agent/queue';
import { secure } from './schemas';
import { apiResponse } from '../lib/apiResponse';
import { listQuery, pageSchema, listResult, prismaPage } from '../lib/pagination';
import { agentJobAcceptedSchema, agentReplySchema, chatMessageSchema } from './responses';

export const chatRoutes: FastifyPluginAsyncZod = async (app) => {
  app.get(
    '/',
    {
      preHandler: app.onlyManager,
      schema: {
        tags: ['chat'],
        security: secure,
        querystring: listQuery,
        response: { 200: pageSchema(chatMessageSchema) },
      },
    },
    async (request, reply) => {
      const { take, skip } = prismaPage(request.query);
      const where = {
        userId: request.user.sub,
        ...(request.query.search
          ? { content: { contains: request.query.search, mode: 'insensitive' as const } }
          : {}),
      };
      const [items, total] = await prisma.$transaction([
        prisma.chatMessage.findMany({
          where,
          orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
          take,
          skip,
        }),
        prisma.chatMessage.count({ where }),
      ]);
      return apiResponse(
        pageSchema(chatMessageSchema),
        listResult(reply, items, total, request.query),
      );
    },
  );
  app.post(
    '/',
    {
      preHandler: app.onlyManager,
      schema: {
        tags: ['chat'],
        security: secure,
        headers: z
          .object({ 'idempotency-key': z.string().trim().min(1).max(128).optional() })
          .passthrough(),
        body: z.object({
          message: z.string().trim().min(1).max(4000),
          async: z.boolean().default(false),
        }),
        response: { 200: agentReplySchema, 202: agentJobAcceptedSchema },
      },
    },
    async (request, reply) => {
      if (!env.AGENT_ENABLED)
        throw app.httpErrors.serviceUnavailable(
          'Agen belum aktif. Isi GEMINI_API_KEY dan AGENT_ENABLED=true.',
        );
      const messages = await prisma.chatMessage.findMany({
        where: { userId: request.user.sub },
        orderBy: { createdAt: 'desc' },
        take: 20,
      });
      const history: Content[] = messages
        .reverse()
        .map((message) => ({ role: message.role, parts: [{ text: message.content }] }));
      const queued = await requestAgent(
        request.user.coopId,
        'chat',
        request.body.message,
        history,
        {
          requesterId: request.user.sub,
          idempotencyKey: request.headers['idempotency-key'],
        },
      );
      const job = request.body.async
        ? queued
        : await waitForAgentJob(queued.id, env.AGENT_HTTP_WAIT_MS);
      if (job.status === 'COMPLETED') return apiResponse(agentReplySchema, job.result);
      return reply
        .code(202)
        .send(apiResponse(agentJobAcceptedSchema, { jobId: job.id, status: job.status }));
    },
  );
};

import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import type { Content } from '@google/genai';
import { z } from 'zod';
import { prisma } from '../db';
import { env } from '../env';
import { requestAgent } from '../agent/queue';
import { secure } from './schemas';
import { apiResponse } from '../lib/apiResponse';
import { legacyListQuery, legacyListSchema, listResult } from '../lib/pagination';
import { agentReplySchema, chatMessageSchema } from './responses';

export const chatRoutes: FastifyPluginAsyncZod = async (app) => {
  app.get(
    '/',
    {
      preHandler: app.onlyManager,
      schema: {
        tags: ['chat'],
        security: secure,
        querystring: legacyListQuery,
        response: { 200: legacyListSchema(chatMessageSchema) },
      },
    },
    async (request, reply) => {
      const where = {
        userId: request.user.sub,
        ...(request.query.search
          ? { content: { contains: request.query.search, mode: 'insensitive' as const } }
          : {}),
      };
      const [items, total] = await prisma.$transaction([
        prisma.chatMessage.findMany({
          where,
          orderBy: { createdAt: 'desc' },
          take: request.query.take,
          skip: request.query.skip,
        }),
        prisma.chatMessage.count({ where }),
      ]);
      return apiResponse(
        legacyListSchema(chatMessageSchema),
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
        body: z.object({ message: z.string().min(1).max(4000) }),
        response: { 200: agentReplySchema },
      },
    },
    async (request) => {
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
      await prisma.chatMessage.create({
        data: { userId: request.user.sub, role: 'user', content: request.body.message },
      });
      const result = await requestAgent(request.user.coopId, 'chat', request.body.message, history);
      if (!result) throw app.httpErrors.serviceUnavailable('Antrean agen dihentikan.');
      await prisma.chatMessage.create({
        data: { userId: request.user.sub, role: 'model', content: result.summary },
      });
      return apiResponse(agentReplySchema, result);
    },
  );
};

import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { prisma } from '../db';
import { env } from '../env';
import { requestAgent, waitForAgentJob } from '../agent/queue';
import { secure } from './schemas';
import { apiResponse } from '../lib/apiResponse';
import { listQuery, pageSchema, listResult, prismaPage } from '../lib/pagination';
import { agentJobAcceptedSchema, agentReplySchema, chatMessageSchema } from './responses';
import { ApiError, required } from '../lib/errors';
import { writeLog } from '../services/activityLog';
import { publish } from '../lib/sse';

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
      const queued = await requestAgent(request.user.coopId, 'chat', request.body.message, [], {
        requesterId: request.user.sub,
        idempotencyKey: request.headers['idempotency-key'],
      });
      const job = request.body.async
        ? queued
        : await waitForAgentJob(queued.id, env.AGENT_HTTP_WAIT_MS);
      if (job.status === 'COMPLETED') return apiResponse(agentReplySchema, job.result);
      return reply
        .code(202)
        .send(apiResponse(agentJobAcceptedSchema, { jobId: job.id, status: job.status }));
    },
  );
  app.delete(
    '/',
    {
      preHandler: app.onlyManager,
      schema: {
        tags: ['chat'],
        summary: 'Hapus seluruh riwayat percakapan akun sendiri; audit tindakan tetap disimpan',
        security: secure,
        response: {
          200: z.object({ success: z.boolean(), deleted_count: z.number().int().nonnegative() }),
          409: z.object({ error: z.string() }),
        },
      },
    },
    async (request) => {
      const { coopId, sub } = request.user;
      const result = await prisma.$transaction(async (tx) => {
        // Serialize against new chat submissions, not the long-running worker.
        await tx.$queryRaw`SELECT pg_advisory_xact_lock(17350, 2)::text`;
        required(
          await tx.user.findFirst({ where: { id: sub, coopId, isActive: true, role: 'MANAGER' } }),
        );
        if (
          await tx.agentJob.count({
            where: {
              coopId,
              requesterId: sub,
              kind: 'CHAT',
              status: { in: ['QUEUED', 'RUNNING'] },
            },
          })
        )
          throw new ApiError(
            409,
            'Agen masih memproses pesan. Tunggu selesai atau batalkan pesan yang masih antre sebelum menghapus riwayat.',
          );
        const deleted = await tx.chatMessage.deleteMany({ where: { userId: sub } });
        // Jobs keep their audit data but cannot reappear through job recovery.
        await tx.agentJob.updateMany({
          where: { coopId, requesterId: sub, kind: 'CHAT', chatArchived: false },
          data: { chatArchived: true },
        });
        await writeLog(
          { coopId, userId: sub, actorType: 'USER' },
          'chat_history_cleared',
          { output: { deletedCount: deleted.count } },
          tx,
        );
        return { success: true, deleted_count: deleted.count };
      });
      publish(coopId, 'chat.cleared', {}, sub);
      return result;
    },
  );
};

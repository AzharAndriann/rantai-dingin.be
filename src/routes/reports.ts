import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { prisma } from '../db';
import { buildPeriodReport, buildReport } from '../services/reports';
import { secure } from './schemas';
import { z } from 'zod';
import { apiResponse } from '../lib/apiResponse';
import { DAY_MS, jakartaDate, jakartaMidnight } from '../lib/time';
import { dailyReportSchema, periodReportSchema } from './responses';
import { agentRunSchema } from './responses';
import { legacyListQuery, legacyListSchema, listResult } from '../lib/pagination';
import { visibleJobs } from './agentJobs';

export const reportRoutes: FastifyPluginAsyncZod = async (app) => {
  app.get(
    '/',
    {
      preHandler: app.onlyManager,
      schema: {
        tags: ['reports'],
        summary: 'Laporan periode per hari; default 7 hari terakhir',
        security: secure,
        querystring: z.object({ from: z.iso.date().optional(), to: z.iso.date().optional() }),
        response: { 200: periodReportSchema },
      },
    },
    async (request) => {
      const to = request.query.to ?? jakartaDate();
      const from =
        request.query.from ?? jakartaDate(new Date(jakartaMidnight(to).getTime() - 6 * DAY_MS));
      return apiResponse(
        periodReportSchema,
        await buildPeriodReport(request.user.coopId, from, to),
      );
    },
  );
  app.get(
    '/daily',
    {
      preHandler: app.onlyManager,
      schema: {
        tags: ['reports'],
        summary: 'Laporan harian; date mengikuti kalender Asia/Jakarta',
        security: secure,
        querystring: z.object({ date: z.iso.date().optional() }),
        response: { 200: dailyReportSchema },
      },
    },
    async (request) =>
      apiResponse(
        dailyReportSchema,
        await buildReport(
          request.user.coopId,
          request.query.date ? jakartaMidnight(request.query.date) : new Date(),
        ),
      ),
  );
  app.get(
    '/agent-runs',
    {
      preHandler: app.onlyManager,
      schema: {
        tags: ['reports'],
        security: secure,
        querystring: legacyListQuery.extend({
          status: z.enum(['running', 'completed', 'failed', 'step_limit']).optional(),
        }),
        response: { 200: legacyListSchema(agentRunSchema) },
      },
    },
    async (request, reply) => {
      const where = {
        coopId: request.user.coopId,
        status: request.query.status,
        OR: [{ jobId: null }, { job: visibleJobs(request.user) }],
        ...(request.query.search
          ? { trigger: { contains: request.query.search, mode: 'insensitive' as const } }
          : {}),
      };
      const [items, total] = await prisma.$transaction([
        prisma.agentRun.findMany({
          where,
          take: request.query.take,
          skip: request.query.skip,
          orderBy: { startedAt: 'desc' },
        }),
        prisma.agentRun.count({ where }),
      ]);
      return apiResponse(
        legacyListSchema(agentRunSchema),
        listResult(reply, items, total, request.query),
      );
    },
  );
};

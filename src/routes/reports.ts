import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { prisma } from '../db';
import { buildPeriodReport, buildReport } from '../services/reports';
import { pagination, secure } from './schemas';
import { z } from 'zod';
import { apiResponse } from '../lib/apiResponse';
import { DAY_MS, jakartaDate, jakartaMidnight } from '../lib/time';
import { dailyReportSchema, periodReportSchema } from './responses';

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

import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { apiResponse } from '../lib/apiResponse';
import { buildDashboard } from '../services/dashboard';
import { dashboardSchema } from './responses';
import { secure } from './schemas';

export const dashboardRoutes: FastifyPluginAsyncZod = async (app) => {
  app.get(
    '/',
    {
      preHandler: app.onlyManager,
      schema: {
        tags: ['dashboard'],
        summary: 'Ringkasan stok, suhu, persetujuan, dan prioritas risiko koperasi',
        security: secure,
        response: { 200: dashboardSchema },
      },
    },
    async (request) => apiResponse(dashboardSchema, await buildDashboard(request.user.coopId)),
  );
};

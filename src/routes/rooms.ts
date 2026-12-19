import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { prisma } from '../db';
import { idParams, secure } from './schemas';
import { z } from 'zod';
import { required } from '../lib/errors';
import { apiResponse } from '../lib/apiResponse';
import { DAY_MS, validateTimeRange } from '../lib/time';
import { roomReadingsSchema } from './responses';

export const roomRoutes: FastifyPluginAsyncZod = async (app) => {
  app.get(
    '/:id/readings',
    {
      preHandler: app.onlyManager,
      schema: {
        tags: ['rooms'],
        summary: 'Riwayat suhu ruang untuk grafik; default 24 jam terakhir',
        security: secure,
        params: idParams,
        querystring: z.object({
          from: z.iso.datetime({ offset: true }).optional(),
          to: z.iso.datetime({ offset: true }).optional(),
          take: z.coerce.number().int().min(1).max(10000).default(2000),
          skip: z.coerce.number().int().nonnegative().default(0),
        }),
        response: { 200: roomReadingsSchema },
      },
    },
    async (request) => {
      const room = required(
        await prisma.room.findFirst({
          where: { id: request.params.id, coopId: request.user.coopId },
        }),
        'Ruang tidak ditemukan.',
      );
      const { take, skip } = request.query;
      const to = request.query.to ? new Date(request.query.to) : new Date();
      const from = request.query.from
        ? new Date(request.query.from)
        : new Date(to.getTime() - DAY_MS);
      validateTimeRange(from, to, 31);
      const where = { roomId: room.id, recordedAt: { gte: from, lt: to } };
      const [readings, total] = await prisma.$transaction([
        prisma.temperatureReading.findMany({
          where,
          take,
          skip,
          orderBy: [{ recordedAt: 'asc' }, { id: 'asc' }],
        }),
        prisma.temperatureReading.count({ where }),
      ]);
      return apiResponse(roomReadingsSchema, {
        room,
        from,
        to,
        readings: readings.map((reading) => ({
          ...reading,
          aboveLimit: reading.tempC > room.maxTempC,
        })),
        total,
        take,
        skip,
        hasMore: skip + readings.length < total,
      });
    },
  );
  app.get(
    '/',
    { preHandler: app.authenticate, schema: { tags: ['rooms'], security: secure } },
    async (request) => {
      return prisma.room.findMany({
        where: { coopId: request.user.coopId },
        include: { readings: { orderBy: { recordedAt: 'desc' }, take: 1 } },
        orderBy: { name: 'asc' },
      });
    },
  );
};

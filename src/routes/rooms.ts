import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { prisma } from '../db';
import { idParams, secure } from './schemas';
import { z } from 'zod';
import { required } from '../lib/errors';
import { apiResponse } from '../lib/apiResponse';
import { DAY_MS, validateTimeRange } from '../lib/time';
import { roomReadingsSchema } from './responses';
import { roomSchema, temperatureReadingSchema } from './responses';
import { ApiError } from '../lib/errors';
import { roomStatus } from '../services/roomStatus';
import { writeLog } from '../services/activityLog';
import { publish } from '../lib/sse';
import { listQuery, pageSchema, listResult, prismaPage, page } from '../lib/pagination';
import { roomWithReadingsSchema } from './responses';
import { manualTemperatureRoutes } from './manualTemperature';

const roomBody = z.strictObject({
  name: z.string().trim().min(1).max(120),
  ideal_temp_c: z.number().min(-60).max(20).default(0),
  max_temp_c: z.number().min(-60).max(80).default(4),
});
const roomEdit = z
  .strictObject({
    name: roomBody.shape.name.optional(),
    ideal_temp_c: z.number().min(-60).max(20).optional(),
    max_temp_c: z.number().min(-60).max(80).optional(),
  })
  .refine((body) => Object.keys(body).length > 0, 'Isi minimal satu perubahan.');

export const roomRoutes: FastifyPluginAsyncZod = async (app) => {
  await app.register(manualTemperatureRoutes);
  app.post(
    '/',
    {
      preHandler: app.onlyManager,
      schema: { tags: ['rooms'], security: secure, body: roomBody, response: { 201: roomSchema } },
    },
    async (request, reply) => {
      const body = request.body;
      if (body.ideal_temp_c > body.max_temp_c)
        throw new ApiError(400, 'Suhu ideal tidak boleh melebihi batas maksimum.');
      const room = await prisma.$transaction(async (tx) => {
        const created = await tx.room.create({
          data: {
            coopId: request.user.coopId,
            name: body.name,
            idealTempC: body.ideal_temp_c,
            maxTempC: body.max_temp_c,
          },
        });
        await writeLog(
          { coopId: request.user.coopId, userId: request.user.sub, actorType: 'USER' },
          'room_created',
          { roomId: created.id, input: body },
          tx,
        );
        return created;
      });
      return reply.code(201).send(apiResponse(roomSchema, room));
    },
  );
  app.get(
    '/:id',
    {
      preHandler: app.authenticate,
      schema: {
        tags: ['rooms'],
        security: secure,
        params: idParams,
        response: { 200: roomSchema.extend({ readings: z.array(temperatureReadingSchema) }) },
      },
    },
    async (request) => {
      const room = required(
        await prisma.room.findFirst({
          where: { id: request.params.id, coopId: request.user.coopId },
          include: { readings: { take: 1, orderBy: { recordedAt: 'desc' } } },
        }),
        'Ruang tidak ditemukan.',
      );
      return apiResponse(roomSchema.extend({ readings: z.array(temperatureReadingSchema) }), room);
    },
  );
  app.patch(
    '/:id',
    {
      preHandler: app.onlyManager,
      schema: {
        tags: ['rooms'],
        security: secure,
        params: idParams,
        body: roomEdit,
        response: { 200: roomSchema },
      },
    },
    async (request) => {
      const { coopId, sub } = request.user;
      const id = request.params.id;
      const updated = await prisma.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT id FROM "Room" WHERE id = ${id} AND "coopId" = ${coopId} FOR UPDATE`;
        const room = required(
          await tx.room.findFirst({
            where: { id, coopId },
            include: { readings: { take: 1, orderBy: { recordedAt: 'desc' } } },
          }),
        );
        const ideal = request.body.ideal_temp_c ?? room.idealTempC;
        const max = request.body.max_temp_c ?? room.maxTempC;
        if (ideal > max) throw new ApiError(400, 'Suhu ideal tidak boleh melebihi batas maksimum.');
        const status = room.readings[0]
          ? roomStatus(room.readings[0].tempC, ideal, max)
          : room.status;
        const result = await tx.room.update({
          where: { id },
          data: { name: request.body.name, idealTempC: ideal, maxTempC: max, status },
        });
        const ctx = { coopId, userId: sub, actorType: 'USER' as const };
        await writeLog(ctx, 'room_updated', { roomId: id, input: request.body }, tx);
        if (status !== room.status)
          await writeLog(ctx, 'room_status_changed', { roomId: id, output: { status } }, tx);
        return result;
      });
      publish(coopId, 'room.updated', { id });
      return apiResponse(roomSchema, updated);
    },
  );
  app.delete(
    '/:id',
    {
      preHandler: app.onlyManager,
      schema: {
        tags: ['rooms'],
        security: secure,
        params: idParams,
        response: { 200: z.object({ success: z.boolean() }) },
      },
    },
    async (request) => {
      const { coopId, sub } = request.user;
      const id = request.params.id;
      await prisma.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT id FROM "Room" WHERE id = ${id} AND "coopId" = ${coopId} FOR UPDATE`;
        required(await tx.room.findFirst({ where: { id, coopId } }));
        if (
          (await tx.batch.count({ where: { roomId: id } })) ||
          (await tx.temperatureReading.count({ where: { roomId: id } }))
        )
          throw new ApiError(409, 'Ruang dengan stok atau riwayat suhu tidak dapat dihapus.');
        await tx.room.delete({ where: { id } });
        await writeLog(
          { coopId, userId: sub, actorType: 'USER' },
          'room_deleted',
          { roomId: id },
          tx,
        );
      });
      publish(coopId, 'room.deleted', { id });
      return { success: true };
    },
  );
  app.get(
    '/:id/readings',
    {
      preHandler: app.onlyManager,
      schema: {
        tags: ['rooms'],
        summary: 'Riwayat suhu ruang untuk grafik; default 24 jam terakhir',
        security: secure,
        params: idParams,
        querystring: listQuery.extend({
          page_size: z.coerce.number().int().min(1).max(10000).default(2000),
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
      const { take, skip } = prismaPage(request.query);
      const to = new Date();
      const from = new Date(to.getTime() - DAY_MS);
      validateTimeRange(from, to, 31);
      const where = {
        roomId: room.id,
        recordedAt: { gte: from, lt: to },
        ...(request.query.search
          ? { source: { contains: request.query.search, mode: 'insensitive' as const } }
          : {}),
      };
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
        ...page(
          readings.map((reading) => ({
            ...reading,
            aboveLimit: reading.tempC > room.maxTempC,
          })),
          total,
          request.query,
        ),
      });
    },
  );
  app.get(
    '/',
    {
      preHandler: app.authenticate,
      schema: {
        tags: ['rooms'],
        security: secure,
        querystring: listQuery,
        response: { 200: pageSchema(roomWithReadingsSchema) },
      },
    },
    async (request, reply) => {
      const { search } = request.query;
      const { take, skip } = prismaPage(request.query);
      const where = {
        coopId: request.user.coopId,
        ...(search ? { name: { contains: search, mode: 'insensitive' as const } } : {}),
      };
      const [items, total] = await prisma.$transaction([
        prisma.room.findMany({
          where,
          take,
          skip,
          include: { readings: { orderBy: { recordedAt: 'desc' }, take: 1 } },
          orderBy: [{ name: 'asc' }, { id: 'asc' }],
        }),
        prisma.room.count({ where }),
      ]);
      return apiResponse(
        pageSchema(roomWithReadingsSchema),
        listResult(reply, items, total, request.query),
      );
    },
  );
};

import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { prisma } from '../db';
import { required } from '../lib/errors';
import { apiResponse } from '../lib/apiResponse';
import { publish } from '../lib/sse';
import { roomStatus } from '../services/roomStatus';
import { writeLog } from '../services/activityLog';
import { recordNotification, deliverNotification } from '../services/notify';
import { enqueueAgent } from '../agent/queue';
import { idParams, secure } from './schemas';

const resultSchema = z.object({
  id: z.string(),
  room_id: z.string(),
  temp_c: z.number(),
  recorded_at: z.iso.datetime(),
  status: z.enum(['GREEN', 'YELLOW', 'RED']),
  status_changed: z.boolean(),
  notification_id: z.string().nullable(),
  became_latest: z.boolean(),
});
export const manualTemperatureRoutes: FastifyPluginAsyncZod = async (app) => {
  app.post(
    '/:id/readings',
    {
      preHandler: app.authenticate,
      config: { rateLimit: { max: 20, timeWindow: '1 minute' } },
      schema: {
        tags: ['rooms'],
        security: secure,
        params: idParams,
        summary: 'Catat suhu manual dengan sesi pengguna koperasi; waktu dicatat server',
        body: z.strictObject({
          temp_c: z.number().min(-60).max(80),
          note: z.string().trim().max(500).optional(),
        }),
        response: { 201: resultSchema },
      },
    },
    async (request, reply) => {
      const { coopId, sub } = request.user;
      const id = request.params.id;
      const result = await prisma.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT id FROM "Room" WHERE id = ${id} AND "coopId" = ${coopId} FOR UPDATE`;
        const room = required(
          await tx.room.findFirst({ where: { id, coopId } }),
          'Ruang tidak ditemukan.',
        );
        const reading = await tx.temperatureReading.create({
          data: {
            roomId: id,
            tempC: request.body.temp_c,
            source: 'manual',
            recordedAt: new Date(),
          },
        });
        const latest = await tx.temperatureReading.findFirstOrThrow({
          where: { roomId: id },
          orderBy: [{ recordedAt: 'desc' }, { id: 'desc' }],
        });
        const status = roomStatus(latest.tempC, room.idealTempC, room.maxTempC);
        await tx.room.update({ where: { id }, data: { status } });
        const changed = status !== room.status;
        const notification =
          changed && status !== 'GREEN'
            ? await recordNotification(
                coopId,
                'Peringatan suhu: ' + room.name,
                'Ruang ' +
                  room.name +
                  ' berubah ke ' +
                  status +
                  '. Suhu terakhir ' +
                  latest.tempC +
                  '°C. Periksa kondisi penyimpanan.',
                tx,
              )
            : null;
        const ctx = { coopId, userId: sub, actorType: 'USER' as const };
        await writeLog(
          ctx,
          'temperature_recorded_manually',
          {
            roomId: id,
            reason: request.body.note || 'Pencatatan suhu manual.',
            input: { tempC: reading.tempC, source: 'manual' },
            output: { readingId: reading.id, recordedAt: reading.recordedAt, status },
          },
          tx,
        );
        if (changed)
          await writeLog(
            ctx,
            'room_status_changed',
            {
              roomId: id,
              input: { previous: room.status },
              output: { status, tempC: latest.tempC, notificationId: notification?.id ?? null },
            },
            tx,
          );
        return { reading, latest, room: { ...room, status }, changed, notification };
      });
      publish(coopId, 'temperature', {
        roomId: id,
        reading: result.reading,
        status: result.room.status,
      });
      if (result.notification) {
        try {
          await deliverNotification(result.notification, {
            type: 'temperature_alert',
            room_id: id,
            status: result.room.status,
            reading_id: result.latest.id,
            temp_c: String(result.latest.tempC),
            recorded_at: result.latest.recordedAt.toISOString(),
          });
        } catch {
          request.log.warn(
            { notificationId: result.notification.id },
            'Manual temperature alert could not be finalized',
          );
        }
      }
      if (result.changed)
        await enqueueAgent(
          coopId,
          'room_status_changed',
          'Pencatatan manual mengubah ruang ' +
            id +
            ' menjadi ' +
            result.room.status +
            '. Peringatan suhu ditangani backend. Evaluasi umur simpan batch di ruang ini dan usulkan tindakan jika diperlukan.',
        );
      return reply.code(201).send(
        apiResponse(resultSchema, {
          id: result.reading.id,
          roomId: id,
          tempC: result.reading.tempC,
          recordedAt: result.reading.recordedAt,
          status: result.room.status,
          statusChanged: result.changed,
          notificationId: result.notification?.id ?? null,
          becameLatest: result.reading.id === result.latest.id,
        }),
      );
    },
  );
};

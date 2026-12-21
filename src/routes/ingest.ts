import { timingSafeEqual } from 'node:crypto';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { prisma } from '../db';
import { env } from '../env';
import { roomStatus } from '../services/roomStatus';
import { writeLog } from '../services/activityLog';
import { publish } from '../lib/sse';
import { enqueueAgent } from '../agent/queue';

export const ingestRoutes: FastifyPluginAsyncZod = async (app) => {
  app.post(
    '/temperature',
    {
      schema: {
        tags: ['ingest'],
        security: [{ deviceKey: [] }],
        body: z.strictObject({
          room_id: z.string().min(1),
          temp_c: z.number().min(-60).max(80),
          source: z.string().min(1).max(80).default('device'),
          recorded_at: z.iso.datetime().optional(),
        }),
      },
      onRequest: async (request) => {
        const key = request.headers['x-device-key'];
        const expected = Buffer.from(env.DEVICE_API_KEY);
        if (
          typeof key !== 'string' ||
          Buffer.byteLength(key) !== expected.length ||
          !timingSafeEqual(Buffer.from(key), expected)
        )
          throw app.httpErrors.unauthorized('Kunci perangkat tidak valid.');
      },
    },
    async (request, reply) => {
      const { room_id: roomId, temp_c: tempC, source } = request.body;
      const recordedAt = request.body.recorded_at ? new Date(request.body.recorded_at) : new Date();
      if (
        recordedAt.getTime() > Date.now() + 60_000 ||
        recordedAt.getTime() < Date.now() - 15 * 60_000
      )
        throw app.httpErrors.badRequest(
          'Waktu sensor harus dalam 15 menit terakhir dan tidak lebih dari 1 menit di masa depan.',
        );
      const result = await prisma.$transaction(async (tx) => {
        // Serialize updates for a room so concurrent/out-of-order readings cannot regress its status.
        await tx.$queryRaw`SELECT id FROM "Room" WHERE id = ${roomId} FOR UPDATE`;
        const room = await tx.room.findUnique({ where: { id: roomId } });
        if (!room) throw app.httpErrors.notFound('Ruang tidak ditemukan.');
        const reading = await tx.temperatureReading.create({
          data: { roomId, tempC, source, recordedAt },
        });
        const latest = await tx.temperatureReading.findFirstOrThrow({
          where: { roomId },
          orderBy: { recordedAt: 'desc' },
        });
        const status = roomStatus(latest.tempC, room.idealTempC, room.maxTempC);
        await tx.room.update({ where: { id: roomId }, data: { status } });
        const changed = status !== room.status;
        if (changed)
          await writeLog(
            { coopId: room.coopId, actorType: 'SYSTEM' },
            'room_status_changed',
            { roomId, input: { previous: room.status }, output: { status, tempC: latest.tempC } },
            tx,
          );
        return { reading, room: { ...room, status }, changed };
      });
      publish(result.room.coopId, 'temperature', {
        roomId,
        reading: result.reading,
        status: result.room.status,
      });
      if (result.changed)
        await enqueueAgent(
          result.room.coopId,
          'room_status_changed',
          `Ruang ${roomId} berubah menjadi ${result.room.status}. Periksa suhu, hitung umur simpan batch di ruang ini, peringatkan staf, dan usulkan tindakan jika perlu.`,
        );
      return reply
        .code(201)
        .send({ id: result.reading.id, status: result.room.status, statusChanged: result.changed });
    },
  );
};

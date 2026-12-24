import { z } from 'zod';
import type { Notification } from '@prisma/client';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { prisma } from '../db';
import { env } from '../env';
import { ApiError, required } from '../lib/errors';
import { apiResponse } from '../lib/apiResponse';
import { writeLog } from '../services/activityLog';
import { notificationDeliveryStatuses } from '../services/notificationStatus';
import { idParams, secure } from './schemas';

const testSchema = z.object({
  id: z.string(),
  status: z.enum(notificationDeliveryStatuses),
  scheduled_for: z.iso.datetime(),
  server_time: z.iso.datetime(),
});
function publicTest(item: Notification) {
  if (!item.scheduledFor) throw new ApiError(409, 'Jadwal tes tidak tersedia.');
  return apiResponse(testSchema, {
    id: item.id,
    status: item.deliveryStatus,
    scheduledFor: item.scheduledFor,
    serverTime: new Date(),
  });
}
export const pushTestRoutes: FastifyPluginAsyncZod = async (app) => {
  app.post(
    '/push-test',
    {
      preHandler: app.authenticate,
      config: { rateLimit: { max: 3, timeWindow: '1 minute' } },
      schema: {
        tags: ['notifications'],
        security: secure,
        summary: 'Jadwalkan tes FCM ke perangkat Android sendiri dalam 30 detik',
        headers: z.object({ 'idempotency-key': z.string().trim().min(1).max(128) }).passthrough(),
        body: z.strictObject({ device_id: z.string().min(1).max(128) }),
        response: { 202: testSchema },
      },
    },
    async (request, reply) => {
      const { coopId, sub } = request.user;
      const deviceId = request.body.device_id;
      const key = 'push-test/' + sub + '/' + request.headers['idempotency-key'];
      const item = await prisma.$transaction(async (tx) => {
        const existing = await tx.notification.findUnique({
          where: { testRequestKey: key },
          include: { recipients: { select: { userId: true } } },
        });
        if (existing) {
          if (
            existing.coopId !== coopId ||
            existing.testDeviceId !== deviceId ||
            !existing.recipients.some((row) => row.userId === sub)
          )
            throw new ApiError(409, 'Kunci tes sudah dipakai untuk perangkat berbeda.');
          return existing;
        }
        if (!env.FIREBASE_SERVICE_ACCOUNT_JSON)
          throw new ApiError(503, 'Layanan push server belum dikonfigurasi.');
        // Serialize registrations, ownership changes and test requests for this exact device.
        const devices = await tx.$queryRaw<{ id: string }[]>`
        SELECT id FROM "DeviceToken" WHERE id = ${deviceId} AND "userId" = ${sub}
        AND platform = 'android' FOR UPDATE`;
        if (!devices.length)
          throw new ApiError(404, 'Perangkat Android belum terdaftar untuk akun ini.');
        const repeated = await tx.notification.findUnique({ where: { testRequestKey: key } });
        if (repeated) return repeated;
        if (
          await tx.notification.findFirst({
            where: { testDeviceId: deviceId, deliveryStatus: { in: ['scheduled', 'sending'] } },
            select: { id: true },
          })
        )
          throw new ApiError(
            409,
            'Tes sebelumnya masih dijadwalkan atau sedang dikirim. Tunggu hingga selesai.',
          );
        const scheduledFor = new Date(Date.now() + 30_000);
        const notification = await tx.notification.create({
          data: {
            coopId,
            title: 'Tes notifikasi SegarLaut',
            body: 'Ini notifikasi percobaan yang Anda jadwalkan dari Pengaturan.',
            deliveryStatus: 'scheduled',
            scheduledFor,
            testDeviceId: deviceId,
            testRequestKey: key,
            recipients: { create: { userId: sub } },
          },
        });
        await writeLog(
          { coopId, userId: sub, actorType: 'USER' },
          'push_test_scheduled',
          { output: { notificationId: notification.id, scheduledFor } },
          tx,
        );
        return notification;
      });
      return reply.code(202).send(publicTest(item));
    },
  );
  app.get(
    '/push-test/:id',
    {
      preHandler: app.authenticate,
      schema: {
        tags: ['notifications'],
        security: secure,
        params: idParams,
        response: { 200: testSchema },
      },
    },
    async (request) =>
      publicTest(
        required(
          await prisma.notification.findFirst({
            where: {
              id: request.params.id,
              coopId: request.user.coopId,
              testRequestKey: { not: null },
              recipients: { some: { userId: request.user.sub } },
            },
          }),
          'Tes notifikasi tidak ditemukan.',
        ),
      ),
  );
};

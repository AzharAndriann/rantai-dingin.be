import { z } from 'zod';
import type { Prisma } from '@prisma/client';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { prisma } from '../db';
import { apiResponse } from '../lib/apiResponse';
import { ApiError, required } from '../lib/errors';
import { page, pageSchema, prismaPage, listQuery } from '../lib/pagination';
import { idParams, secure } from './schemas';
import { pushTestRoutes } from './pushTests';
import { notificationDeliveryStatuses } from '../services/notificationStatus';

const notificationSchema = z.object({
  id: z.string(),
  title: z.string(),
  body: z.string(),
  created_at: z.iso.datetime(),
  read_at: z.iso.datetime().nullable(),
  delivery_status: z.enum(notificationDeliveryStatuses),
});
const deviceSchema = z.object({
  id: z.string(),
  platform: z.string(),
  created_at: z.iso.datetime(),
});
function visibleNotification(coopId: string): Prisma.NotificationWhereInput {
  return { coopId, AND: [{ OR: [{ scheduledFor: null }, { scheduledFor: { lte: new Date() } }] }] };
}
export const notificationRoutes: FastifyPluginAsyncZod = async (app) => {
  await app.register(pushTestRoutes);
  app.get(
    '/',
    {
      preHandler: app.authenticate,
      schema: {
        tags: ['notifications'],
        security: secure,
        querystring: listQuery,
        response: { 200: pageSchema(notificationSchema) },
      },
    },
    async (request) => {
      const { search } = request.query;
      const { take, skip } = prismaPage(request.query);
      const where = {
        userId: request.user.sub,
        notification: {
          ...visibleNotification(request.user.coopId),
          ...(search
            ? {
                OR: [
                  { title: { contains: search, mode: 'insensitive' as const } },
                  { body: { contains: search, mode: 'insensitive' as const } },
                ],
              }
            : {}),
        },
      };
      const [rows, total] = await prisma.$transaction([
        prisma.notificationRecipient.findMany({
          where,
          take,
          skip,
          orderBy: [{ notification: { createdAt: 'desc' } }, { id: 'desc' }],
          include: { notification: true },
        }),
        prisma.notificationRecipient.count({ where }),
      ]);
      return apiResponse(
        pageSchema(notificationSchema),
        page(
          rows.map((row) => ({ ...row.notification, readAt: row.readAt })),
          total,
          request.query,
        ),
      );
    },
  );
  app.get(
    '/unread-count',
    {
      preHandler: app.authenticate,
      schema: {
        tags: ['notifications'],
        security: secure,
        response: { 200: z.object({ count: z.number().int() }) },
      },
    },
    async (request) => ({
      count: await prisma.notificationRecipient.count({
        where: {
          userId: request.user.sub,
          readAt: null,
          notification: visibleNotification(request.user.coopId),
        },
      }),
    }),
  );
  app.patch(
    '/:id/read',
    {
      preHandler: app.authenticate,
      schema: {
        tags: ['notifications'],
        security: secure,
        params: idParams,
        response: { 200: notificationSchema },
      },
    },
    async (request) => {
      const where = {
        notificationId: request.params.id,
        userId: request.user.sub,
        notification: visibleNotification(request.user.coopId),
      };
      await prisma.notificationRecipient.updateMany({
        where: { ...where, readAt: null },
        data: { readAt: new Date() },
      });
      const row = required(
        await prisma.notificationRecipient.findFirst({ where, include: { notification: true } }),
      );
      return apiResponse(notificationSchema, { ...row.notification, readAt: row.readAt });
    },
  );
  app.post(
    '/read-all',
    {
      preHandler: app.authenticate,
      schema: {
        tags: ['notifications'],
        security: secure,
        response: { 200: z.object({ updated: z.number().int() }) },
      },
    },
    async (request) => ({
      updated: (
        await prisma.notificationRecipient.updateMany({
          where: {
            userId: request.user.sub,
            notification: visibleNotification(request.user.coopId),
            readAt: null,
          },
          data: { readAt: new Date() },
        })
      ).count,
    }),
  );
  app.get(
    '/devices',
    {
      preHandler: app.authenticate,
      schema: {
        tags: ['notifications'],
        security: secure,
        querystring: listQuery,
        response: { 200: pageSchema(deviceSchema) },
      },
    },
    async (request) => {
      const { take, skip } = prismaPage(request.query);
      const where = {
        userId: request.user.sub,
        ...(request.query.search
          ? { platform: { contains: request.query.search, mode: 'insensitive' as const } }
          : {}),
      };
      const [items, total] = await prisma.$transaction([
        prisma.deviceToken.findMany({
          where,
          take,
          skip,
          select: { id: true, platform: true, createdAt: true },
          orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        }),
        prisma.deviceToken.count({ where }),
      ]);
      return apiResponse(pageSchema(deviceSchema), page(items, total, request.query));
    },
  );
  app.post(
    '/devices',
    {
      preHandler: app.authenticate,
      config: { rateLimit: { max: 20, timeWindow: '1 minute' } },
      schema: {
        tags: ['notifications'],
        security: secure,
        body: z.strictObject({
          token: z.string().min(20).max(4096),
          platform: z.enum(['web', 'android', 'ios']),
        }),
        response: { 200: deviceSchema },
      },
    },
    async (request) => {
      const device = await prisma.deviceToken.upsert({
        where: { token: request.body.token },
        create: { ...request.body, userId: request.user.sub },
        update: { userId: request.user.sub, platform: request.body.platform },
        select: { id: true, platform: true, createdAt: true },
      });
      return apiResponse(deviceSchema, device);
    },
  );
  app.delete(
    '/devices/:id',
    {
      preHandler: app.authenticate,
      schema: {
        tags: ['notifications'],
        security: secure,
        params: idParams,
        response: { 200: z.object({ success: z.boolean() }) },
      },
    },
    async (request) => {
      if (
        !(
          await prisma.deviceToken.deleteMany({
            where: { id: request.params.id, userId: request.user.sub },
          })
        ).count
      )
        throw new ApiError(404, 'Perangkat tidak ditemukan.');
      return { success: true };
    },
  );
};

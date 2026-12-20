import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { prisma } from '../db';
import { batchEditSchema, createBatch, editBatch } from '../services/batches';
import { refreshBatch } from '../services/shelfLife';
import { presignPhoto, presignPhotoRead } from '../services/storage';
import { enqueueAgent } from '../agent/queue';
import { publish } from '../lib/sse';
import { batchBody, idParams, pagination, secure } from './schemas';
import { ApiError, required } from '../lib/errors';
import { apiResponse } from '../lib/apiResponse';
import { batchDetailSchema, photoReadSchema, photoUploadSchema } from './responses';

export const batchRoutes: FastifyPluginAsyncZod = async (app) => {
  app.patch(
    '/:id',
    {
      preHandler: app.authenticate,
      schema: {
        tags: ['batches'],
        summary: 'Koreksi batch aktif atau ganti/hapus foto; usulan aktif mengunci perubahan',
        security: secure,
        params: idParams,
        body: batchEditSchema,
        response: { 200: batchDetailSchema },
      },
    },
    async (request) =>
      apiResponse(
        batchDetailSchema,
        await editBatch(request.params.id, request.body, {
          coopId: request.user.coopId,
          userId: request.user.sub,
          actorType: 'USER',
        }),
      ),
  );
  app.get(
    '/:id/photo',
    {
      preHandler: app.authenticate,
      schema: {
        tags: ['batches'],
        summary: 'URL baca foto batch yang berlaku 5 menit',
        security: secure,
        params: idParams,
        response: { 200: photoReadSchema },
      },
    },
    async (request, reply) => {
      const batch = required(
        await prisma.batch.findFirst({
          where: { id: request.params.id, coopId: request.user.coopId },
          select: { photoUrl: true },
        }),
        'Batch tidak ditemukan.',
      );
      if (!batch.photoUrl) throw new ApiError(404, 'Batch belum memiliki foto.');
      const result = await presignPhotoRead(request.user.coopId, batch.photoUrl);
      reply.header('cache-control', 'private, no-store');
      return apiResponse(photoReadSchema, result);
    },
  );
  app.get(
    '/:id',
    {
      preHandler: app.authenticate,
      schema: {
        tags: ['batches'],
        summary: 'Detail batch beserta spesies dan ruang',
        security: secure,
        params: idParams,
        response: { 200: batchDetailSchema },
      },
    },
    async (request) => {
      const batch = required(
        await prisma.batch.findFirst({
          where: { id: request.params.id, coopId: request.user.coopId },
          include: { species: true, room: true },
        }),
        'Batch tidak ditemukan.',
      );
      return apiResponse(batchDetailSchema, batch);
    },
  );
  app.get(
    '/',
    {
      preHandler: app.authenticate,
      schema: {
        tags: ['batches'],
        security: secure,
        querystring: pagination.extend({
          status: z.enum(['IN_STORAGE', 'SOLD', 'DISCARDED']).optional(),
        }),
      },
    },
    async (request) => {
      const { take, skip, status } = request.query;
      return prisma.batch.findMany({
        where: { coopId: request.user.coopId, status },
        take,
        skip,
        orderBy: [{ priorityRank: { sort: 'asc', nulls: 'last' } }, { receivedAt: 'asc' }],
        include: { species: true, room: true },
      });
    },
  );
  app.get(
    '/species',
    { preHandler: app.authenticate, schema: { tags: ['batches'], security: secure } },
    () => prisma.fishSpecies.findMany({ orderBy: { name: 'asc' } }),
  );
  app.post(
    '/photo-upload',
    {
      preHandler: app.authenticate,
      schema: {
        tags: ['batches'],
        security: secure,
        body: z.strictObject({ mime_type: z.enum(['image/jpeg', 'image/png', 'image/webp']) }),
        response: { 200: photoUploadSchema },
      },
    },
    async (request, reply) => {
      const result = await presignPhoto(request.user.coopId, request.body.mime_type);
      reply.header('cache-control', 'private, no-store');
      return apiResponse(photoUploadSchema, result);
    },
  );
  app.post(
    '/',
    {
      preHandler: app.authenticate,
      schema: { tags: ['batches'], security: secure, body: batchBody },
    },
    async (request, reply) => {
      const ctx = {
        coopId: request.user.coopId,
        userId: request.user.sub,
        actorType: 'USER' as const,
      };
      const body = request.body;
      const batch = await createBatch(
        {
          code: body.code,
          speciesId: body.species_id,
          roomId: body.room_id,
          fishermanName: body.fisherman_name,
          weightKg: body.weight_kg,
          receivedAt: body.received_at,
          photoKey: body.photo_key,
        },
        ctx,
      );
      const refreshed = await refreshBatch(ctx.coopId, batch.id);
      publish(ctx.coopId, 'batch.created', { id: batch.id });
      enqueueAgent(
        ctx.coopId,
        'batch_created',
        `Batch ${batch.id} baru masuk. Evaluasi umur simpan dan prioritas penjualan.`,
      );
      return reply.code(201).send(refreshed);
    },
  );
};

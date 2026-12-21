import { z } from 'zod';
import type { Prisma } from '@prisma/client';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { prisma } from '../db';
import { runToolFromAgent } from '../agent/executor';
import { apiResponse } from '../lib/apiResponse';
import { ApiError, required } from '../lib/errors';
import { listQuery, page, pageSchema } from '../lib/pagination';
import { emailSettings, buyerEmail } from '../services/email';
import { createOfferDraft, offerDraftInput } from '../services/offerDrafts';
import {
  approvalSchema,
  batchDetailSchema,
  offerSchema,
  emailDeliveryStatusSchema,
} from './responses';
import { idParams, secure } from './schemas';

const include = { buyer: true, emailDelivery: true } satisfies Prisma.OfferInclude;
const detailSchema = offerSchema.extend({ batch: batchDetailSchema });
const bodySchema = z.strictObject({
  batch_id: offerDraftInput.shape.batchId,
  buyer_id: offerDraftInput.shape.buyerId,
  price_per_kg: offerDraftInput.shape.pricePerKg,
  message: offerDraftInput.shape.message,
});

export const offerRoutes: FastifyPluginAsyncZod = async (app) => {
  app.get(
    '/',
    {
      preHandler: app.onlyManager,
      schema: {
        tags: ['offers'],
        security: secure,
        querystring: listQuery.extend({
          batch_id: z.string().optional(),
          buyer_id: z.string().optional(),
          status: z.enum(['DRAFT', 'SENT', 'ACCEPTED', 'REJECTED']).optional(),
          email_status: emailDeliveryStatusSchema.optional(),
        }),
        response: { 200: pageSchema(offerSchema) },
      },
    },
    async (request) => {
      const { take, skip, batch_id, buyer_id, status, email_status, search } = request.query;
      const where: Prisma.OfferWhereInput = {
        batch: { coopId: request.user.coopId },
        buyer: { coopId: request.user.coopId },
        batchId: batch_id,
        buyerId: buyer_id,
        status,
        ...(email_status ? { emailDelivery: { status: email_status } } : {}),
        ...(search
          ? {
              OR: [
                { message: { contains: search, mode: 'insensitive' } },
                { buyer: { name: { contains: search, mode: 'insensitive' } } },
                { batch: { code: { contains: search, mode: 'insensitive' } } },
              ],
            }
          : {}),
      };
      const [items, total] = await prisma.$transaction([
        prisma.offer.findMany({
          where,
          include,
          take,
          skip,
          orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        }),
        prisma.offer.count({ where }),
      ]);
      return apiResponse(pageSchema(offerSchema), page(items, total, request.query));
    },
  );
  app.get(
    '/:id',
    {
      preHandler: app.onlyManager,
      schema: {
        tags: ['offers'],
        security: secure,
        params: idParams,
        response: { 200: detailSchema },
      },
    },
    async (request) =>
      apiResponse(
        detailSchema,
        required(
          await prisma.offer.findFirst({
            where: {
              id: request.params.id,
              batch: { coopId: request.user.coopId },
              buyer: { coopId: request.user.coopId },
            },
            include: { ...include, batch: { include: { species: true, room: true } } },
          }),
          'Penawaran tidak ditemukan.',
        ),
      ),
  );
  app.post(
    '/',
    {
      preHandler: app.onlyManager,
      schema: {
        tags: ['offers'],
        security: secure,
        body: bodySchema,
        response: { 201: offerSchema },
      },
    },
    async (request, reply) => {
      const { batch_id, buyer_id, price_per_kg, message } = request.body;
      const item = await createOfferDraft(
        { batchId: batch_id, buyerId: buyer_id, pricePerKg: price_per_kg, message },
        {
          coopId: request.user.coopId,
          userId: request.user.sub,
          actorType: 'USER',
        },
      );
      return reply.code(201).send(apiResponse(offerSchema, item));
    },
  );
  app.post(
    '/:id/request-send',
    {
      preHandler: app.onlyManager,
      config: { rateLimit: { max: 10, timeWindow: '1 minute' } },
      schema: {
        tags: ['offers'],
        security: secure,
        params: idParams,
        summary: 'Buat usulan pengiriman email; tetap memerlukan endpoint approve',
        body: z
          .strictObject({
            reason: z
              .string()
              .trim()
              .min(5)
              .max(2000)
              .default('Kirim penawaran email kepada pembeli.'),
          })
          .default({ reason: 'Kirim penawaran email kepada pembeli.' }),
        response: { 200: approvalSchema },
      },
    },
    async (request) => {
      emailSettings();
      const offer = required(
        await prisma.offer.findFirst({
          where: {
            id: request.params.id,
            status: 'DRAFT',
            batch: { coopId: request.user.coopId, status: 'IN_STORAGE' },
            buyer: { coopId: request.user.coopId },
          },
          include,
        }),
        'Draf penawaran aktif tidak ditemukan.',
      );
      if (offer.emailDelivery)
        throw new ApiError(409, 'Penawaran sudah memiliki pengiriman; periksa status emailnya.');
      buyerEmail(offer.buyer.channel, offer.buyer.contact);
      // Reuse the same proposal/dedupe path as AI, without invoking a model.
      const result = await runToolFromAgent(
        'kirim_penawaran',
        {
          offerId: offer.id,
          alasan: request.body.reason,
          dampak_rupiah: 0,
          alternatif: [],
        },
        { coopId: request.user.coopId, userId: request.user.sub, actorType: 'USER' },
      );
      const proposed = z
        .object({ status: z.literal('pending_approval'), id_persetujuan: z.string() })
        .safeParse(result);
      if (!proposed.success) throw new ApiError(400, 'Usulan pengiriman tidak dapat dibuat.');
      const approval = required(
        await prisma.approval.findFirst({
          where: { id: proposed.data.id_persetujuan, coopId: request.user.coopId },
        }),
      );
      return apiResponse(approvalSchema, approval);
    },
  );
};

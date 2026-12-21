import { z } from 'zod';
import { Prisma } from '@prisma/client';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { prisma } from '../db';
import { ApiError, required } from '../lib/errors';
import { apiResponse } from '../lib/apiResponse';
import { listQuery, page, pageSchema, prismaPage } from '../lib/pagination';
import { writeLog } from '../services/activityLog';
import { buyerSchema } from './responses';
import { idParams, secure } from './schemas';
import { buyerEmail } from '../services/email';

const buyerFields = {
  name: z.string().trim().min(1).max(120),
  contact: z.string().trim().min(3).max(254),
  channel: z.enum(['whatsapp', 'email']),
  interested_species: z.array(z.string().min(1)).max(100),
  offered_price_per_kg: z.number().int().positive().max(100000000).nullable(),
};
const createBody = z.strictObject({
  ...buyerFields,
  channel: buyerFields.channel.default('whatsapp'),
  interested_species: buyerFields.interested_species.default([]),
  offered_price_per_kg: buyerFields.offered_price_per_kg.optional(),
});
const editBody = z
  .strictObject(buyerFields)
  .partial()
  .refine((body) => Object.keys(body).length > 0, 'Isi minimal satu perubahan.');

async function validSpecies(ids: string[] | undefined, tx: Prisma.TransactionClient) {
  if (!ids?.length) return;
  if (new Set(ids).size !== ids.length)
    throw new ApiError(400, 'interested_species harus berisi ID spesies yang valid dan unik.');
  // Keep species alive until this buyer write commits; deletion takes FOR UPDATE.
  const species = await tx.$queryRaw<{ id: string }[]>(Prisma.sql`
    SELECT id FROM "FishSpecies" WHERE id IN (${Prisma.join(ids)}) ORDER BY id FOR KEY SHARE
  `);
  if (species.length !== ids.length)
    throw new ApiError(400, 'interested_species harus berisi ID spesies yang valid dan unik.');
}

export const buyerRoutes: FastifyPluginAsyncZod = async (app) => {
  app.get(
    '/',
    {
      preHandler: app.onlyManager,
      schema: {
        tags: ['buyers'],
        security: secure,
        querystring: listQuery,
        response: { 200: pageSchema(buyerSchema) },
      },
    },
    async (request) => {
      const { search } = request.query;
      const { take, skip } = prismaPage(request.query);
      const where = {
        coopId: request.user.coopId,
        ...(search
          ? {
              OR: [
                { name: { contains: search, mode: 'insensitive' as const } },
                { contact: { contains: search, mode: 'insensitive' as const } },
              ],
            }
          : {}),
      };
      const [items, total] = await prisma.$transaction([
        prisma.buyer.findMany({ where, take, skip, orderBy: [{ name: 'asc' }, { id: 'asc' }] }),
        prisma.buyer.count({ where }),
      ]);
      return apiResponse(pageSchema(buyerSchema), page(items, total, request.query));
    },
  );
  app.get(
    '/:id',
    {
      preHandler: app.onlyManager,
      schema: {
        tags: ['buyers'],
        security: secure,
        params: idParams,
        response: { 200: buyerSchema },
      },
    },
    async (request) =>
      apiResponse(
        buyerSchema,
        required(
          await prisma.buyer.findFirst({
            where: { id: request.params.id, coopId: request.user.coopId },
          }),
        ),
      ),
  );
  app.post(
    '/',
    {
      preHandler: app.onlyManager,
      schema: {
        tags: ['buyers'],
        security: secure,
        body: createBody,
        response: { 201: buyerSchema },
      },
    },
    async (request, reply) => {
      const body = request.body;
      if (body.channel === 'email') buyerEmail(body.channel, body.contact);
      const result = await prisma.$transaction(async (tx) => {
        await validSpecies(body.interested_species, tx);
        const item = await tx.buyer.create({
          data: {
            coopId: request.user.coopId,
            name: body.name,
            contact: body.contact,
            channel: body.channel,
            interestedSpecies: body.interested_species,
            offeredPricePerKg: body.offered_price_per_kg,
          },
        });
        await writeLog(
          { coopId: request.user.coopId, userId: request.user.sub, actorType: 'USER' },
          'buyer_created',
          { output: { buyerId: item.id } },
          tx,
        );
        return item;
      });
      return reply.code(201).send(apiResponse(buyerSchema, result));
    },
  );
  app.patch(
    '/:id',
    {
      preHandler: app.onlyManager,
      schema: {
        tags: ['buyers'],
        security: secure,
        params: idParams,
        body: editBody,
        response: { 200: buyerSchema },
      },
    },
    async (request) => {
      const body = request.body;
      const result = await prisma.$transaction(async (tx) => {
        const current = required(
          await tx.buyer.findFirst({
            where: { id: request.params.id, coopId: request.user.coopId },
          }),
          'Pembeli tidak ditemukan.',
        );
        await validSpecies(body.interested_species, tx);
        const channel = body.channel ?? current.channel;
        if (channel === 'email') buyerEmail(channel, body.contact ?? current.contact);
        const item = await tx.buyer.updateMany({
          where: { id: request.params.id, coopId: request.user.coopId },
          data: {
            name: body.name,
            contact: body.contact,
            channel: body.channel,
            interestedSpecies: body.interested_species,
            offeredPricePerKg: body.offered_price_per_kg,
          },
        });
        if (!item.count) throw new ApiError(404, 'Pembeli tidak ditemukan.');
        await writeLog(
          { coopId: request.user.coopId, userId: request.user.sub, actorType: 'USER' },
          'buyer_updated',
          { output: { buyerId: request.params.id } },
          tx,
        );
        return tx.buyer.findUniqueOrThrow({ where: { id: request.params.id } });
      });
      return apiResponse(buyerSchema, result);
    },
  );
  app.delete(
    '/:id',
    {
      preHandler: app.onlyManager,
      schema: {
        tags: ['buyers'],
        security: secure,
        params: idParams,
        response: { 200: z.object({ success: z.boolean() }) },
      },
    },
    async (request) => {
      await prisma.$transaction(async (tx) => {
        required(
          await tx.buyer.findFirst({
            where: { id: request.params.id, coopId: request.user.coopId },
          }),
        );
        if (await tx.offer.count({ where: { buyerId: request.params.id } }))
          throw new ApiError(409, 'Pembeli yang memiliki riwayat penawaran tidak dapat dihapus.');
        await tx.buyer.delete({ where: { id: request.params.id } });
        await writeLog(
          { coopId: request.user.coopId, userId: request.user.sub, actorType: 'USER' },
          'buyer_deleted',
          { output: { buyerId: request.params.id } },
          tx,
        );
      });
      return { success: true };
    },
  );
};

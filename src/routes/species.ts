import { z } from 'zod';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { prisma } from '../db';
import { apiResponse } from '../lib/apiResponse';
import { ApiError, required } from '../lib/errors';
import { listQuery, page, pageSchema, prismaPage } from '../lib/pagination';
import { writeLog } from '../services/activityLog';
import { speciesSchema } from './responses';
import { idParams, secure } from './schemas';

const speciesFields = {
  name: z.string().trim().min(1).max(120),
  base_shelf_life_hours: z.number().positive(),
  max_safe_temp_c: z.number().min(-60).max(80),
  acceleration_per_deg_c: z.number().nonnegative(),
  reference_price_per_kg: z.number().int().nonnegative().max(2147483647),
};
const createBody = z.strictObject({
  ...speciesFields,
  max_safe_temp_c: speciesFields.max_safe_temp_c.default(4),
  acceleration_per_deg_c: speciesFields.acceleration_per_deg_c.default(0.5),
});
const editBody = z
  .strictObject(speciesFields)
  .partial()
  .refine((body) => Object.keys(body).length > 0, 'Isi minimal satu perubahan.');
const errorSchema = z.object({ error: z.string() });

function speciesData(body: Partial<z.infer<typeof createBody>>) {
  return {
    name: body.name,
    baseShelfLifeHours: body.base_shelf_life_hours,
    maxSafeTempC: body.max_safe_temp_c,
    accelerationPerDegC: body.acceleration_per_deg_c,
    referencePricePerKg: body.reference_price_per_kg,
  };
}

// Registered inside /api/batches to preserve the existing species list URL.
export const speciesRoutes: FastifyPluginAsyncZod = async (app) => {
  app.get(
    '/species',
    {
      preHandler: app.authenticate,
      schema: {
        tags: ['species'],
        summary: 'Daftar master spesies bersama seluruh koperasi',
        security: secure,
        querystring: listQuery,
        response: { 200: pageSchema(speciesSchema) },
      },
    },
    async (request) => {
      const { take, skip } = prismaPage(request.query);
      const where = request.query.search
        ? { name: { contains: request.query.search, mode: 'insensitive' as const } }
        : {};
      const [items, total] = await prisma.$transaction([
        prisma.fishSpecies.findMany({
          where,
          take,
          skip,
          orderBy: [{ name: 'asc' }, { id: 'asc' }],
        }),
        prisma.fishSpecies.count({ where }),
      ]);
      return apiResponse(pageSchema(speciesSchema), page(items, total, request.query));
    },
  );
  app.get(
    '/species/:id',
    {
      preHandler: app.authenticate,
      schema: {
        tags: ['species'],
        summary: 'Detail spesies',
        security: secure,
        params: idParams,
        response: { 200: speciesSchema, 404: errorSchema },
      },
    },
    async (request) =>
      apiResponse(
        speciesSchema,
        required(
          await prisma.fishSpecies.findUnique({ where: { id: request.params.id } }),
          'Spesies tidak ditemukan.',
        ),
      ),
  );
  app.post(
    '/species',
    {
      preHandler: app.onlyManager,
      schema: {
        tags: ['species'],
        summary: 'Tambah spesies bersama (MANAGER)',
        security: secure,
        body: createBody,
        response: { 201: speciesSchema, 409: errorSchema },
      },
    },
    async (request, reply) => {
      const body = request.body;
      const species = await prisma.$transaction(async (tx) => {
        const created = await tx.fishSpecies.create({
          data: {
            name: body.name,
            baseShelfLifeHours: body.base_shelf_life_hours,
            maxSafeTempC: body.max_safe_temp_c,
            accelerationPerDegC: body.acceleration_per_deg_c,
            referencePricePerKg: body.reference_price_per_kg,
          },
        });
        await writeLog(
          { coopId: request.user.coopId, userId: request.user.sub, actorType: 'USER' },
          'species_created',
          { input: body, output: { speciesId: created.id } },
          tx,
        );
        return created;
      });
      return reply.code(201).send(apiResponse(speciesSchema, species));
    },
  );
  app.patch(
    '/species/:id',
    {
      preHandler: app.onlyManager,
      schema: {
        tags: ['species'],
        summary: 'Ubah spesies bersama (MANAGER)',
        security: secure,
        params: idParams,
        body: editBody,
        response: { 200: speciesSchema, 404: errorSchema, 409: errorSchema },
      },
    },
    async (request) => {
      const id = request.params.id;
      const body = request.body;
      const species = await prisma.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT id FROM "FishSpecies" WHERE id = ${id} FOR UPDATE`;
        const current = required(
          await tx.fishSpecies.findUnique({ where: { id } }),
          'Spesies tidak ditemukan.',
        );
        const updated = await tx.fishSpecies.update({ where: { id }, data: speciesData(body) });
        if (
          updated.baseShelfLifeHours !== current.baseShelfLifeHours ||
          updated.maxSafeTempC !== current.maxSafeTempC ||
          updated.accelerationPerDegC !== current.accelerationPerDegC
        ) {
          // Stored estimates must not keep using the previous species parameters.
          await tx.batch.updateMany({
            where: { speciesId: id, status: 'IN_STORAGE' },
            data: { remainingHours: null, confidence: 'LOW', priorityRank: null },
          });
        }
        await writeLog(
          { coopId: request.user.coopId, userId: request.user.sub, actorType: 'USER' },
          'species_updated',
          { input: body, output: { speciesId: id } },
          tx,
        );
        return updated;
      });
      return apiResponse(speciesSchema, species);
    },
  );
  app.delete(
    '/species/:id',
    {
      preHandler: app.onlyManager,
      schema: {
        tags: ['species'],
        summary: 'Hapus spesies yang belum digunakan (MANAGER)',
        security: secure,
        params: idParams,
        response: {
          200: z.object({ success: z.boolean() }),
          404: errorSchema,
          409: errorSchema,
        },
      },
    },
    async (request) => {
      const id = request.params.id;
      await prisma.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT id FROM "FishSpecies" WHERE id = ${id} FOR UPDATE`;
        const species = required(
          await tx.fishSpecies.findUnique({ where: { id } }),
          'Spesies tidak ditemukan.',
        );
        if (await tx.batch.count({ where: { speciesId: id } }))
          throw new ApiError(
            409,
            'Spesies yang memiliki stok atau riwayat batch tidak dapat dihapus.',
          );
        // Older seed data also stores the species name alongside its ID.
        if (await tx.buyer.count({ where: { interestedSpecies: { hasSome: [id, species.name] } } }))
          throw new ApiError(409, 'Spesies masih tercantum pada minat pembeli.');
        await tx.fishSpecies.delete({ where: { id } });
        await writeLog(
          { coopId: request.user.coopId, userId: request.user.sub, actorType: 'USER' },
          'species_deleted',
          { output: { speciesId: id } },
          tx,
        );
      });
      return { success: true };
    },
  );
};

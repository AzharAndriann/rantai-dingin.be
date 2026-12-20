import { z } from 'zod';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { prisma } from '../db';
import { ApiError, required } from '../lib/errors';
import { apiResponse } from '../lib/apiResponse';
import { listQuery, page, pageSchema } from '../lib/pagination';
import { writeLog } from '../services/activityLog';
import { idParams, secure } from './schemas';

const fields = {
  name: z.string().trim().min(1).max(120),
  email: z
    .email()
    .max(254)
    .transform((v) => v.toLowerCase()),
  role: z.enum(['MANAGER', 'STAFF']),
  password: z.string().min(12).max(200),
  is_active: z.boolean(),
};
const createBody = z.strictObject({
  name: fields.name,
  email: fields.email,
  password: fields.password,
  role: fields.role.default('STAFF'),
});
const editBody = z
  .strictObject(fields)
  .partial()
  .refine((body) => Object.keys(body).length > 0, 'Isi minimal satu perubahan.');
const userSchema = z.object({
  id: z.string(),
  coop_id: z.string(),
  name: z.string(),
  email: z.email(),
  role: fields.role,
  is_active: z.boolean(),
  created_at: z.iso.datetime(),
});
const select = {
  id: true,
  coopId: true,
  name: true,
  email: true,
  role: true,
  isActive: true,
  createdAt: true,
} as const;

async function updateUser(
  coopId: string,
  actorId: string,
  id: string,
  body: z.infer<typeof editBody>,
) {
  const passwordHash = body.password
    ? await Bun.password.hash(body.password, { algorithm: 'argon2id' })
    : undefined;
  return prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM "Cooperative" WHERE id = ${coopId} FOR UPDATE`;
    if (
      !(await tx.user.findFirst({
        where: { id: actorId, coopId, role: 'MANAGER', isActive: true },
      }))
    )
      throw new ApiError(403, 'Hanya pengelola aktif.');
    const target = required(await tx.user.findFirst({ where: { id, coopId } }));
    if (
      target.role === 'MANAGER' &&
      target.isActive &&
      (body.role === 'STAFF' || body.is_active === false)
    ) {
      if (
        !(await tx.user.count({
          where: { coopId, role: 'MANAGER', isActive: true, id: { not: id } },
        }))
      )
        throw new ApiError(409, 'Koperasi harus memiliki minimal satu pengelola aktif.');
    }
    const changedAccess =
      passwordHash !== undefined ||
      (body.role !== undefined && body.role !== target.role) ||
      (body.is_active !== undefined && body.is_active !== target.isActive);
    const user = await tx.user.update({
      where: { id },
      data: {
        name: body.name,
        email: body.email,
        role: body.role,
        isActive: body.is_active,
        passwordHash,
        ...(changedAccess ? { tokenVersion: { increment: 1 } } : {}),
      },
      select,
    });
    await writeLog(
      { coopId, userId: actorId, actorType: 'USER' },
      'user_updated',
      { output: { userId: id, fields: Object.keys(body) } },
      tx,
    );
    return user;
  });
}

export const userRoutes: FastifyPluginAsyncZod = async (app) => {
  app.get(
    '/',
    {
      preHandler: app.onlyManager,
      schema: {
        tags: ['users'],
        security: secure,
        querystring: listQuery.extend({ is_active: z.enum(['true', 'false']).optional() }),
        response: { 200: pageSchema(userSchema) },
      },
    },
    async (request) => {
      const { take, skip, search, is_active } = request.query;
      const where = {
        coopId: request.user.coopId,
        ...(is_active ? { isActive: is_active === 'true' } : {}),
        ...(search
          ? {
              OR: [
                { name: { contains: search, mode: 'insensitive' as const } },
                { email: { contains: search, mode: 'insensitive' as const } },
              ],
            }
          : {}),
      };
      const [items, total] = await prisma.$transaction([
        prisma.user.findMany({
          where,
          take,
          skip,
          select,
          orderBy: [{ name: 'asc' }, { id: 'asc' }],
        }),
        prisma.user.count({ where }),
      ]);
      return apiResponse(pageSchema(userSchema), page(items, total, { take, skip }));
    },
  );
  app.get(
    '/:id',
    {
      preHandler: app.onlyManager,
      schema: {
        tags: ['users'],
        security: secure,
        params: idParams,
        response: { 200: userSchema },
      },
    },
    async (request) =>
      apiResponse(
        userSchema,
        required(
          await prisma.user.findFirst({
            where: { id: request.params.id, coopId: request.user.coopId },
            select,
          }),
        ),
      ),
  );
  app.post(
    '/',
    {
      preHandler: app.onlyManager,
      schema: {
        tags: ['users'],
        security: secure,
        body: createBody,
        response: { 201: userSchema },
      },
    },
    async (request, reply) => {
      const passwordHash = await Bun.password.hash(request.body.password, {
        algorithm: 'argon2id',
      });
      const user = await prisma.$transaction(async (tx) => {
        const created = await tx.user.create({
          data: {
            coopId: request.user.coopId,
            name: request.body.name,
            email: request.body.email,
            role: request.body.role,
            passwordHash,
          },
          select,
        });
        await writeLog(
          { coopId: request.user.coopId, userId: request.user.sub, actorType: 'USER' },
          'user_created',
          { output: { userId: created.id } },
          tx,
        );
        return created;
      });
      return reply.code(201).send(apiResponse(userSchema, user));
    },
  );
  app.patch(
    '/:id',
    {
      preHandler: app.onlyManager,
      schema: {
        tags: ['users'],
        security: secure,
        params: idParams,
        body: editBody,
        response: { 200: userSchema },
      },
    },
    async (request) =>
      apiResponse(
        userSchema,
        await updateUser(request.user.coopId, request.user.sub, request.params.id, request.body),
      ),
  );
  app.delete(
    '/:id',
    {
      preHandler: app.onlyManager,
      schema: {
        tags: ['users'],
        summary: 'Nonaktifkan akun dan cabut seluruh sesi; histori tetap tersimpan',
        security: secure,
        params: idParams,
        response: { 200: z.object({ success: z.boolean() }) },
      },
    },
    async (request) => {
      await updateUser(request.user.coopId, request.user.sub, request.params.id, {
        is_active: false,
      });
      return { success: true };
    },
  );
};

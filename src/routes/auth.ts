import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { prisma } from '../db';
import { required } from '../lib/errors';
import { profileSchema } from './responses';
import { secure } from './schemas';

// Use the same expensive password check when an email is unknown.
const dummyHash = Bun.password.hash('not-a-real-account-password', { algorithm: 'argon2id' });

export const authRoutes: FastifyPluginAsyncZod = async (app) => {
  app.post(
    '/change-password',
    {
      preHandler: app.authenticate,
      config: { rateLimit: { max: 10, timeWindow: '1 minute' } },
      schema: {
        tags: ['auth'],
        security: secure,
        body: z.strictObject({
          current_password: z.string().min(1).max(200),
          new_password: z.string().min(12).max(200),
        }),
        response: { 200: z.object({ success: z.boolean() }) },
      },
    },
    async (request) => {
      const user = await prisma.user.findFirst({
        where: { id: request.user.sub, coopId: request.user.coopId, isActive: true },
      });
      if (!user || !(await Bun.password.verify(request.body.current_password, user.passwordHash)))
        throw app.httpErrors.unauthorized('Kata sandi saat ini salah.');
      const passwordHash = await Bun.password.hash(request.body.new_password, {
        algorithm: 'argon2id',
      });
      const changed = await prisma.user.updateMany({
        where: { id: user.id, isActive: true, passwordHash: user.passwordHash },
        data: { passwordHash, tokenVersion: { increment: 1 } },
      });
      if (!changed.count) throw app.httpErrors.conflict('Akun berubah; silakan login kembali.');
      return { success: true };
    },
  );
  app.get(
    '/me',
    {
      preHandler: app.authenticate,
      schema: {
        tags: ['auth'],
        summary: 'Profil pengguna yang sedang login',
        security: secure,
        response: { 200: z.object({ user: profileSchema }) },
      },
    },
    async (request) => {
      const user = required(
        await prisma.user.findFirst({
          where: { id: request.user.sub, coopId: request.user.coopId },
          select: {
            id: true,
            name: true,
            email: true,
            role: true,
            coopId: true,
            createdAt: true,
            coop: { select: { id: true, name: true } },
          },
        }),
        'Pengguna tidak ditemukan.',
      );
      return {
        user: {
          id: user.id,
          name: user.name,
          email: user.email,
          role: user.role,
          coop_id: user.coopId,
          created_at: user.createdAt.toISOString(),
          cooperative: user.coop,
        },
      };
    },
  );
  app.post(
    '/login',
    {
      config: { rateLimit: { max: 10, timeWindow: '1 minute' } },
      schema: {
        tags: ['auth'],
        body: z.object({
          email: z
            .email()
            .max(254)
            .transform((v) => v.toLowerCase()),
          password: z.string().min(1).max(200),
        }),
        response: {
          200: z.object({
            token: z.string(),
            user: z.object({
              id: z.string(),
              name: z.string(),
              role: z.enum(['MANAGER', 'STAFF']),
              coop_id: z.string(),
            }),
          }),
        },
      },
    },
    async (request) => {
      const user = await prisma.user.findUnique({ where: { email: request.body.email } });
      const valid = await Bun.password.verify(
        request.body.password,
        user?.passwordHash ?? (await dummyHash),
      );
      if (!user || !user.isActive || !valid)
        throw app.httpErrors.unauthorized('Email atau kata sandi salah.');
      return {
        token: app.jwt.sign({
          sub: user.id,
          coopId: user.coopId,
          role: user.role,
          version: user.tokenVersion,
        }),
        user: { id: user.id, name: user.name, role: user.role, coop_id: user.coopId },
      };
    },
  );
};

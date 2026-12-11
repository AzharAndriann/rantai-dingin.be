import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { prisma } from '../db';

// Use the same expensive password check when an email is unknown.
const dummyHash = Bun.password.hash('not-a-real-account-password', { algorithm: 'argon2id' });

export const authRoutes: FastifyPluginAsyncZod = async (app) => {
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
      if (!user || !valid) throw app.httpErrors.unauthorized('Email atau kata sandi salah.');
      return {
        token: app.jwt.sign({ sub: user.id, coopId: user.coopId, role: user.role }),
        user: { id: user.id, name: user.name, role: user.role, coop_id: user.coopId },
      };
    },
  );
};

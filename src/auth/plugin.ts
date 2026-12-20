import fp from 'fastify-plugin';
import jwt from '@fastify/jwt';
import type { FastifyReply, FastifyRequest } from 'fastify';
import type { Role } from '@prisma/client';
import { env } from '../env';
import { prisma } from '../db';
import { z } from 'zod';

export interface Session {
  sub: string;
  coopId: string;
  role: Role;
  version?: number;
}

declare module '@fastify/jwt' {
  interface FastifyJWT {
    payload: Session;
    user: Session;
  }
}
declare module 'fastify' {
  interface FastifyInstance {
    authenticate(request: FastifyRequest, reply: FastifyReply): Promise<void>;
    onlyManager(request: FastifyRequest, reply: FastifyReply): Promise<void>;
  }
}

export const authPlugin = fp(async (app) => {
  await app.register(jwt, { secret: env.JWT_SECRET, sign: { expiresIn: '8h' } });
  app.decorate('authenticate', async (request: FastifyRequest) => {
    await request.jwtVerify();
    const payload = z
      .object({
        sub: z.string().min(1),
        coopId: z.string().min(1),
        role: z.enum(['MANAGER', 'STAFF']),
        version: z.number().int().nonnegative().optional(),
      })
      .safeParse(request.user);
    if (!payload.success) throw app.httpErrors.unauthorized('Sesi tidak berlaku.');
    const user = await prisma.user.findFirst({
      where: { id: payload.data.sub, coopId: payload.data.coopId, isActive: true },
    });
    if (!user || (payload.data.version ?? 0) !== user.tokenVersion)
      throw app.httpErrors.unauthorized('Sesi tidak berlaku. Silakan login kembali.');
    request.user = {
      sub: user.id,
      coopId: user.coopId,
      role: user.role,
      version: user.tokenVersion,
    };
  });
  app.decorate('onlyManager', async (request: FastifyRequest, reply: FastifyReply) => {
    await app.authenticate(request, reply);
    if (request.user.role !== 'MANAGER') throw app.httpErrors.forbidden('Hanya pengelola.');
  });
});

import fp from 'fastify-plugin';
import jwt from '@fastify/jwt';
import type { FastifyReply, FastifyRequest } from 'fastify';
import type { Role } from '@prisma/client';
import { env } from '../env';
import { prisma } from '../db';

export interface Session {
  sub: string;
  coopId: string;
  role: Role;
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
    const user = await prisma.user.findFirst({
      where: { id: request.user.sub, coopId: request.user.coopId },
    });
    if (!user) throw app.httpErrors.unauthorized('Sesi tidak berlaku.');
    request.user = { sub: user.id, coopId: user.coopId, role: user.role };
  });
  app.decorate('onlyManager', async (request: FastifyRequest, reply: FastifyReply) => {
    await app.authenticate(request, reply);
    if (request.user.role !== 'MANAGER') throw app.httpErrors.forbidden('Hanya pengelola.');
  });
});

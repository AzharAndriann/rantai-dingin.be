import Fastify, { LogController } from 'fastify';
import cors from '@fastify/cors';
import helmet from '@fastify/helmet';
import rateLimit from '@fastify/rate-limit';
import sensible from '@fastify/sensible';
import swagger from '@fastify/swagger';
import swaggerUi from '@fastify/swagger-ui';
import {
  jsonSchemaTransform,
  serializerCompiler,
  validatorCompiler,
} from 'fastify-type-provider-zod';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { env } from './env';
import { Prisma } from '@prisma/client';
import { authPlugin } from './auth/plugin';
import { authRoutes } from './routes/auth';
import { roomRoutes } from './routes/rooms';
import { batchRoutes } from './routes/batches';
import { ingestRoutes } from './routes/ingest';
import { approvalRoutes } from './routes/approvals';
import { activityRoutes } from './routes/activity';
import { chatRoutes } from './routes/chat';
import { reportRoutes } from './routes/reports';
import { eventRoutes } from './routes/events';
import { toSnakeCaseKeys } from './lib/case';
import { dashboardRoutes } from './routes/dashboard';
import { buyerRoutes } from './routes/buyers';
import { userRoutes } from './routes/users';
import { notificationRoutes } from './routes/notifications';
import { agentJobRoutes } from './routes/agentJobs';
import { emailDeliveryRoutes } from './routes/emailDeliveries';
import { offerRoutes } from './routes/offers';
import { marketPriceRoutes } from './routes/marketPrices';

export async function buildApp({ logger = env.NODE_ENV !== 'test' } = {}) {
  const app = Fastify({
    logger:
      logger && env.NODE_ENV === 'development' ? { transport: { target: 'pino-pretty' } } : logger,
    logController: new LogController({ disableRequestLogging: true }),
  }).withTypeProvider<ZodTypeProvider>();
  app.setValidatorCompiler(validatorCompiler);
  app.setSerializerCompiler(serializerCompiler);
  app.addHook('preSerialization', async (request, _reply, payload) => {
    // Swagger is an OpenAPI document with its own field naming convention.
    return request.routeOptions.url?.startsWith('/api/') ? toSnakeCaseKeys(payload) : payload;
  });
  await app.register(helmet, { contentSecurityPolicy: false });
  await app.register(swagger, {
    openapi: {
      info: { title: 'SegarLaut API', version: '0.1.0' },
      components: {
        securitySchemes: {
          bearerAuth: { type: 'http', scheme: 'bearer', bearerFormat: 'JWT' },
          deviceKey: { type: 'apiKey', in: 'header', name: 'x-device-key' },
        },
      },
    },
    transform: jsonSchemaTransform,
  });
  await app.register(swaggerUi, { routePrefix: '/docs' });
  await app.register(cors, {
    methods: ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    origin: env.CORS_ORIGIN === '*' ? true : env.CORS_ORIGIN.split(',').map((v) => v.trim()),
    exposedHeaders: ['x-total-count', 'x-total-page', 'x-page', 'x-page-size'],
  });
  await app.register(rateLimit, { max: 200, timeWindow: '1 minute' });
  await app.register(sensible);
  app.setErrorHandler(
    (error: Error & { statusCode?: number; validation?: unknown }, request, reply) => {
      if (error instanceof Prisma.PrismaClientKnownRequestError) {
        if (error.code === 'P2002')
          return reply.code(409).send({ error: 'Data sudah ada atau usulan duplikat.' });
        if (error.code === 'P2025') return reply.code(404).send({ error: 'Data tidak ditemukan.' });
        if (error.code === 'P2003')
          return reply.code(409).send({ error: 'Data masih digunakan oleh data lain.' });
      }
      const statusCode = error.statusCode ?? 500;
      if (statusCode >= 500) request.log.error(error);
      return reply
        .code(statusCode)
        .send({ error: statusCode >= 500 ? 'Layanan tidak tersedia.' : error.message });
    },
  );
  await app.register(authPlugin);
  await app.register(notificationRoutes, { prefix: '/api/notifications' });
  await app.register(userRoutes, { prefix: '/api/users' });
  await app.register(buyerRoutes, { prefix: '/api/buyers' });
  await app.register(dashboardRoutes, { prefix: '/api/dashboard' });
  await app.register(authRoutes, { prefix: '/api/auth' });
  await app.register(roomRoutes, { prefix: '/api/rooms' });
  await app.register(batchRoutes, { prefix: '/api/batches' });
  await app.register(ingestRoutes, { prefix: '/api/ingest' });
  await app.register(approvalRoutes, { prefix: '/api/approvals' });
  await app.register(activityRoutes, { prefix: '/api/activity' });
  await app.register(chatRoutes, { prefix: '/api/chat' });
  await app.register(agentJobRoutes, { prefix: '/api/agent-jobs' });
  await app.register(emailDeliveryRoutes, { prefix: '/api/email-deliveries' });
  await app.register(offerRoutes, { prefix: '/api/offers' });
  await app.register(marketPriceRoutes, { prefix: '/api/market-prices' });
  await app.register(reportRoutes, { prefix: '/api/reports' });
  await app.register(eventRoutes, { prefix: '/api/events' });
  app.get(
    '/health',
    {
      schema: { tags: ['health'], response: { 200: z.object({ ok: z.literal(true) }) } },
    },
    async () => ({ ok: true as const }),
  );
  return app;
}

import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { events } from '../lib/sse';
import { secure } from './schemas';
import { toSnakeCaseKeys } from '../lib/case';

export const eventRoutes: FastifyPluginAsyncZod = async (app) => {
  const connections = new Set<() => void>();
  app.addHook('preClose', async () => {
    for (const close of connections) close();
  });
  app.get(
    '/',
    {
      schema: {
        tags: ['events'],
        security: secure,
        querystring: z.object({ token: z.string().max(4096).optional() }),
      },
      preHandler: async (request, reply) => {
        if (!request.headers.authorization && request.query.token)
          request.headers.authorization = `Bearer ${request.query.token}`;
        await app.authenticate(request, reply);
      },
    },
    async (request, reply) => {
      const token = request.headers.authorization!.slice(7);
      const expiration = app.jwt.decode<{ exp?: number }>(token)?.exp ?? 0;
      reply.hijack();
      // Preserve headers set by CORS/Helmet before taking control of the socket.
      for (const [name, value] of Object.entries(reply.getHeaders())) {
        if (value !== undefined) reply.raw.setHeader(name, value);
      }
      reply.raw.writeHead(200, {
        'content-type': 'text/event-stream',
        'cache-control': 'no-cache, no-transform',
        connection: 'keep-alive',
        'x-accel-buffering': 'no',
      });
      reply.raw.write('event: ready\ndata: {}\n\n');
      const listener = (event: {
        type: string;
        data: unknown;
        at: string;
        recipientUserId?: string;
      }) => {
        if (event.recipientUserId && event.recipientUserId !== request.user.sub) return;
        if (reply.raw.writableLength > 65536) {
          reply.raw.end();
          return;
        }
        reply.raw.write(
          `event: ${event.type}\ndata: ${JSON.stringify(toSnakeCaseKeys({ type: event.type, data: event.data, at: event.at }))}\n\n`,
        );
      };
      events.on(request.user.coopId, listener);
      const heartbeat = setInterval(() => {
        void app
          .authenticate(request, reply)
          .then(() => {
            if (!reply.raw.destroyed && !reply.raw.writableEnded)
              reply.raw.write(': heartbeat\n\n');
          })
          .catch(() => reply.raw.end());
      }, 25000);
      const timeout = setTimeout(
        () => reply.raw.end(),
        Math.max(1, Math.min(600000, expiration * 1000 - Date.now())),
      );
      const close = () => {
        reply.raw.end();
        cleanup();
      };
      const cleanup = () => {
        clearInterval(heartbeat);
        clearTimeout(timeout);
        events.off(request.user.coopId, listener);
        connections.delete(close);
      };
      reply.raw.once('close', cleanup);
      connections.add(close);
    },
  );
};

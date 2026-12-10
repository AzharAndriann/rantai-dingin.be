import { buildApp } from './app';
import { prisma } from './db';
import { env } from './env';

const app = await buildApp();
app.addHook('onClose', async () => {
  await prisma.$disconnect();
});
for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => {
    void app.close();
  });
}

try {
  await prisma.$connect();
  await app.listen({ port: env.PORT, host: '0.0.0.0' });
} catch (error) {
  app.log.error(error);
  await app.close();
  process.exitCode = 1;
}

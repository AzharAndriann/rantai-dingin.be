import { buildApp } from './app';
import { prisma } from './db';
import { env } from './env';
import { startScheduler } from './agent/scheduler';
import { startAgents, stopAgents } from './agent/queue';
import { recoverInterruptedApprovals } from './services/approvalRecovery';
import { startEmailWorker, stopEmailWorker } from './services/emailWorker';
import { startPushTestWorker, stopPushTestWorker } from './services/pushTestWorker';

const app = await buildApp();
let stopScheduler: (() => Promise<void>) | undefined;
app.addHook('preClose', async () => {
  await stopScheduler?.();
  await stopAgents();
  await stopEmailWorker();
  await stopPushTestWorker();
});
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
  await recoverInterruptedApprovals();
  startAgents(app.log);
  startEmailWorker(app.log);
  startPushTestWorker(app.log);
  stopScheduler = startScheduler(app.log);
  await app.listen({ port: env.PORT, host: '0.0.0.0' });
} catch (error) {
  app.log.error(error);
  await app.close();
  process.exitCode = 1;
}

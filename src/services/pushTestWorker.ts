import type { Notification } from '@prisma/client';
import type { FastifyBaseLogger } from 'fastify';
import { prisma } from '../db';
import { deliverNotification } from './notify';
let timer: ReturnType<typeof setTimeout> | undefined;
let active: Promise<void> | undefined;
let stopped = false;

async function deliverTest(job: Notification, logger: FastifyBaseLogger) {
  try {
    const recipient = await prisma.notificationRecipient.findFirst({
      where: { notificationId: job.id, user: { coopId: job.coopId, isActive: true } },
      select: { userId: true },
    });
    // A removed/reassigned device must never redirect the test to another account.
    if (!recipient || !job.testDeviceId) {
      await prisma.notification.update({
        where: { id: job.id },
        data: { deliveryStatus: 'cancelled' },
      });
      return;
    }
    await deliverNotification(
      job,
      { type: 'push_test', user_id: recipient.userId },
      {
        deviceId: job.testDeviceId,
        recipientUserId: recipient.userId,
        androidOnly: true,
        ttlMs: 60_000,
        collapseKey: 'segarlaut-push-test',
      },
    );
  } catch {
    // FCM has no request idempotency guarantee; never replay an uncertain send.
    await prisma.notification
      .updateMany({
        where: { id: job.id, deliveryStatus: 'sending' },
        data: { deliveryStatus: 'unknown' },
      })
      .catch(() => undefined);
    logger.warn({ notificationId: job.id }, 'Push test result could not be finalized');
  }
}
async function processDue(logger: FastifyBaseLogger) {
  await prisma.notification.updateMany({
    where: {
      testRequestKey: { not: null },
      deliveryStatus: 'sending',
      deliveryStartedAt: { lt: new Date(Date.now() - 120_000) },
    },
    data: { deliveryStatus: 'unknown' },
  });
  // Do not deliver obsolete test messages long after a server outage.
  await prisma.notification.updateMany({
    where: {
      testRequestKey: { not: null },
      deliveryStatus: 'scheduled',
      scheduledFor: { lt: new Date(Date.now() - 300_000) },
    },
    data: { deliveryStatus: 'cancelled' },
  });
  const jobs = await prisma.$transaction(async (tx) => {
    const candidates = await tx.$queryRaw<{ id: string }[]>`
      SELECT id FROM "Notification" WHERE "deliveryStatus" = 'scheduled'
      AND "testRequestKey" IS NOT NULL AND "scheduledFor" <= CURRENT_TIMESTAMP
      ORDER BY "scheduledFor", id LIMIT 10 FOR UPDATE SKIP LOCKED`;
    if (!candidates.length || stopped) return [];
    const ids = candidates.map((row) => row.id);
    await tx.notification.updateMany({
      where: { id: { in: ids }, deliveryStatus: 'scheduled' },
      data: { deliveryStatus: 'sending', deliveryStartedAt: new Date() },
    });
    return tx.notification.findMany({ where: { id: { in: ids } } });
  });
  await Promise.all(jobs.map((job) => deliverTest(job, logger)));
}
export function startPushTestWorker(logger: FastifyBaseLogger) {
  if (timer || active || stopped) return;
  const tick = () => {
    active = processDue(logger)
      .catch(() => logger.warn('Push test queue could not be processed'))
      .finally(() => {
        active = undefined;
        if (!stopped) timer = setTimeout(tick, 1000);
      });
  };
  tick();
}
export async function stopPushTestWorker() {
  stopped = true;
  clearTimeout(timer);
  timer = undefined;
  await active;
}

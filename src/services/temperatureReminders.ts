import { createHash } from 'node:crypto';
import type { Notification, PrismaClient } from '@prisma/client';
import type { FastifyBaseLogger } from 'fastify';
import { prisma } from '../db';
import { deliverNotification } from './notify';

export const TEMPERATURE_REMINDER_CRON = '0 * * * *';
const prefix = 'temperature-reminder-';
const hourMs = 60 * 60 * 1000;

export function temperatureReminderId(coopId: string, time: Date) {
  const hour = new Date(Math.floor(time.getTime() / hourMs) * hourMs);
  return (
    prefix +
    createHash('sha256')
      .update(coopId + ':' + hour.toISOString())
      .digest('hex')
  );
}

export async function sendTemperatureReminders(
  logger: Pick<FastifyBaseLogger, 'error'>,
  options: { now?: Date; db?: PrismaClient; deliver?: typeof deliverNotification } = {},
) {
  const now = options.now ?? new Date();
  const hour = new Date(Math.floor(now.getTime() / hourMs) * hourMs);
  const db = options.db ?? prisma;
  const deliver = options.deliver ?? deliverNotification;
  // An interrupted send is uncertain: do not replay it after a restart.
  await db.notification.updateMany({
    where: {
      id: { startsWith: prefix },
      testRequestKey: null,
      deliveryStatus: 'sending',
      deliveryStartedAt: { lt: new Date(now.getTime() - 5 * 60000) },
    },
    data: { deliveryStatus: 'unknown' },
  });
  const coops = await db.cooperative.findMany({
    where: { rooms: { some: {} }, users: { some: { role: 'STAFF', isActive: true } } },
    select: { id: true },
  });
  for (const coop of coops) {
    let claimed: Notification | null = null;
    try {
      const id = temperatureReminderId(coop.id, hour);
      claimed = await db.$transaction(async (tx) => {
        const staff = await tx.user.findMany({
          where: { coopId: coop.id, role: 'STAFF', isActive: true },
          select: { id: true },
        });
        if (!staff.length) return null;
        const result = await tx.notification.createMany({
          data: {
            id,
            coopId: coop.id,
            title: 'Waktunya mencatat suhu',
            body: 'Periksa suhu ruang pendingin dan catat hasil pengukuran di SegarLaut.',
            scheduledFor: hour,
            deliveryStartedAt: now,
            deliveryStatus: 'sending',
          },
          skipDuplicates: true,
        });
        if (!result.count) return null;
        await tx.notificationRecipient.createMany({
          data: staff.map((user) => ({ notificationId: id, userId: user.id })),
        });
        return tx.notification.findUniqueOrThrow({ where: { id } });
      });
      if (!claimed) continue;
      await deliver(
        claimed,
        { type: 'temperature_reminder', reminder_hour: hour.toISOString() },
        {
          recipientRole: 'STAFF',
          androidOnly: true,
          ttlMs: hourMs,
          collapseKey: 'segarlaut-temperature-reminder',
        },
      );
    } catch (error) {
      if (claimed) {
        await db.notification
          .updateMany({
            where: { id: claimed.id, deliveryStatus: 'sending' },
            data: { deliveryStatus: 'unknown' },
          })
          .catch((failure: unknown) =>
            logger.error(
              { err: failure, notificationId: claimed?.id },
              'Reminder status could not be finalized',
            ),
          );
      }
      logger.error({ err: error, coopId: coop.id }, 'Temperature reminder failed');
    }
  }
}

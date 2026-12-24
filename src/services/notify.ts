import { cert, getApps, initializeApp, type ServiceAccount } from 'firebase-admin/app';
import { getMessaging } from 'firebase-admin/messaging';
import { env } from '../env';
import { publish } from '../lib/sse';
import { prisma } from '../db';
import type { Notification, Prisma } from '@prisma/client';

// Call inside the business transaction so an alert cannot be lost between
// committing a room status change and saving its recipients/history.
export async function recordNotification(
  coopId: string,
  title: string,
  body: string,
  db: Prisma.TransactionClient,
) {
  const users = await db.user.findMany({
    where: { coopId, isActive: true },
    select: { id: true },
  });
  return db.notification.create({
    data: {
      coopId,
      title,
      body,
      recipients: { createMany: { data: users.map((user) => ({ userId: user.id })) } },
    },
  });
}

// Network delivery happens only after the caller's database transaction commits.
export async function deliverNotification(
  notification: Notification,
  data: Record<string, string> = {},
  target: {
    deviceId?: string;
    recipientUserId?: string;
    androidOnly?: boolean;
    ttlMs?: number;
    collapseKey?: string;
  } = {},
) {
  const { id, coopId, title, body } = notification;
  publish(
    coopId,
    'notification',
    {
      id: notification.id,
      title,
      body,
      createdAt: notification.createdAt,
    },
    target.recipientUserId,
  );
  if (!env.FIREBASE_SERVICE_ACCOUNT_JSON) {
    await prisma.notification.update({ where: { id }, data: { deliveryStatus: 'not_configured' } });
    return { id: notification.id, sse: true, push: 'not_configured' };
  }
  let attempted = false;
  try {
    const firebase =
      getApps().find((app) => app.name === 'segarlaut-notifications') ??
      initializeApp(
        {
          credential: cert(JSON.parse(env.FIREBASE_SERVICE_ACCOUNT_JSON) as ServiceAccount),
        },
        'segarlaut-notifications',
      );
    const devices = await prisma.deviceToken.findMany({
      where: {
        ...(target.deviceId ? { id: target.deviceId } : {}),
        ...(target.androidOnly ? { platform: 'android' } : {}),
        user: {
          coopId,
          isActive: true,
          ...(target.recipientUserId ? { id: target.recipientUserId } : {}),
          notifications: { some: { notificationId: id } },
        },
      },
    });
    let failures = 0;
    for (let offset = 0; offset < devices.length; offset += 500) {
      const chunk = devices.slice(offset, offset + 500);
      attempted = true;
      const result = await getMessaging(firebase).sendEachForMulticast({
        tokens: chunk.map((device) => device.token),
        notification: { title, body },
        data: { ...data, notification_id: notification.id, coop_id: coopId },
        android: {
          priority: 'high',
          ...(target.ttlMs !== undefined ? { ttl: target.ttlMs } : {}),
          ...(target.collapseKey ? { collapseKey: target.collapseKey } : {}),
          notification: { channelId: 'default', sound: 'default' },
        },
      });
      failures += result.failureCount;
      const invalidIds = result.responses.flatMap((response, i) =>
        [
          'messaging/registration-token-not-registered',
          'messaging/invalid-registration-token',
        ].includes(response.error?.code ?? '')
          ? [chunk[i]!.id]
          : [],
      );
      if (invalidIds.length)
        await prisma.deviceToken.deleteMany({ where: { id: { in: invalidIds } } });
    }
    const status = !devices.length
      ? 'no_devices'
      : failures === devices.length
        ? 'failed'
        : failures
          ? 'partial'
          : 'sent';
    await prisma.notification.update({
      where: { id: notification.id },
      data: { deliveryStatus: status },
    });
    return { id: notification.id, sse: true, push: status };
  } catch {
    const status = target.deviceId && attempted ? 'unknown' : 'failed';
    await prisma.notification.update({
      where: { id: notification.id },
      data: { deliveryStatus: status },
    });
    return { id: notification.id, sse: true, push: status };
  }
}

export async function notify(coopId: string, title: string, body: string) {
  const notification = await prisma.$transaction((tx) =>
    recordNotification(coopId, title, body, tx),
  );
  return deliverNotification(notification);
}

import { cert, getApps, initializeApp, type ServiceAccount } from 'firebase-admin/app';
import { getMessaging } from 'firebase-admin/messaging';
import { env } from '../env';
import { publish } from '../lib/sse';
import { prisma } from '../db';

export async function notify(coopId: string, title: string, body: string) {
  const notification = await prisma.$transaction(async (tx) => {
    const users = await tx.user.findMany({
      where: { coopId, isActive: true },
      select: { id: true },
    });
    return tx.notification.create({
      data: {
        coopId,
        title,
        body,
        recipients: { createMany: { data: users.map((user) => ({ userId: user.id })) } },
      },
    });
  });
  publish(coopId, 'notification', {
    id: notification.id,
    title,
    body,
    createdAt: notification.createdAt,
  });
  if (!env.FIREBASE_SERVICE_ACCOUNT_JSON)
    return { id: notification.id, sse: true, push: 'not_configured' };
  try {
    const firebase =
      getApps()[0] ??
      initializeApp({
        credential: cert(JSON.parse(env.FIREBASE_SERVICE_ACCOUNT_JSON) as ServiceAccount),
      });
    const devices = await prisma.deviceToken.findMany({
      where: { user: { coopId, isActive: true } },
    });
    let failures = 0;
    for (let offset = 0; offset < devices.length; offset += 500) {
      const chunk = devices.slice(offset, offset + 500);
      const result = await getMessaging(firebase).sendEachForMulticast({
        tokens: chunk.map((device) => device.token),
        notification: { title, body },
        data: { notification_id: notification.id },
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
    const status = failures ? 'partial' : devices.length ? 'sent' : 'no_devices';
    await prisma.notification.update({
      where: { id: notification.id },
      data: { deliveryStatus: status },
    });
    return { id: notification.id, sse: true, push: status };
  } catch {
    await prisma.notification.update({
      where: { id: notification.id },
      data: { deliveryStatus: 'failed' },
    });
    return { id: notification.id, sse: true, push: 'failed' };
  }
}

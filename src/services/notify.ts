import { cert, getApps, initializeApp, type ServiceAccount } from 'firebase-admin/app';
import { getMessaging } from 'firebase-admin/messaging';
import { env } from '../env';
import { publish } from '../lib/sse';

export async function notify(coopId: string, title: string, body: string) {
  publish(coopId, 'notification', { title, body });
  if (!env.FIREBASE_SERVICE_ACCOUNT_JSON) return { sse: true, push: 'not_configured' };
  const firebase =
    getApps()[0] ??
    initializeApp({
      credential: cert(JSON.parse(env.FIREBASE_SERVICE_ACCOUNT_JSON) as ServiceAccount),
    });
  // Client tokens must be subscribed to this tenant topic by a trusted backend.
  const messageId = await getMessaging(firebase).send({
    topic: `coop-${coopId}`,
    notification: { title, body },
  });
  return { sse: true, push: messageId };
}

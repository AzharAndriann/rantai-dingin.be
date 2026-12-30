import { expect, mock, test } from 'bun:test';
import type { Notification, PrismaClient } from '@prisma/client';
import {
  sendTemperatureReminders,
  temperatureReminderId,
} from '../../src/services/temperatureReminders';
import type { deliverNotification } from '../../src/services/notify';
const now = new Date('2026-12-30T02:00:00Z');
function fixture(coopIds = ['coop-1']) {
  const rows = new Map<string, Notification>();
  const user = {
    findMany: mock(async ({ where }: { where: { coopId: string } }) => [
      { id: where.coopId + '-staff' },
    ]),
  };
  const notification = {
    createMany: mock(async ({ data }: { data: Notification }) => {
      if (rows.has(data.id)) return { count: 0 };
      rows.set(
        data.id,
        Object.assign({ testDeviceId: null, testRequestKey: null, createdAt: now }, data),
      );
      return { count: 1 };
    }),
    findUniqueOrThrow: mock(async ({ where }: { where: { id: string } }) => rows.get(where.id)!),
    updateMany: mock(
      async ({
        where,
        data,
      }: {
        where: { id?: string; deliveryStatus: string };
        data: { deliveryStatus: string };
      }) => {
        const item = typeof where.id === 'string' ? rows.get(where.id) : undefined;
        if (item && item.deliveryStatus === where.deliveryStatus) {
          item.deliveryStatus = data.deliveryStatus;
          return { count: 1 };
        }
        return { count: 0 };
      },
    ),
  };
  const notificationRecipient = { createMany: mock(async () => ({ count: 1 })) };
  const tx = { user, notification, notificationRecipient };
  const cooperative = { findMany: mock(async () => coopIds.map((id) => ({ id }))) };
  const db = {
    cooperative,
    notification,
    $transaction: mock(async (work: (value: typeof tx) => Promise<unknown>) => work(tx)),
  };
  const deliver = mock<typeof deliverNotification>(async (item) => {
    item.deliveryStatus = 'sent';
    return { id: item.id, sse: true, push: 'sent' };
  });
  const logger = { error: mock(() => {}) };
  const run = (time = now) =>
    sendTemperatureReminders(logger, { db: db as unknown as PrismaClient, deliver, now: time });
  return { rows, db, tx, cooperative, deliver, logger, run };
}

test('hourly key is stable within an hour and independent across cooperatives', () => {
  expect(temperatureReminderId('coop-1', now)).toBe(
    temperatureReminderId('coop-1', new Date(now.getTime() + 3599999)),
  );
  expect(temperatureReminderId('coop-1', now)).not.toBe(temperatureReminderId('coop-2', now));
  expect(temperatureReminderId('coop-1', now)).not.toBe(
    temperatureReminderId('coop-1', new Date(now.getTime() + 3600000)),
  );
});

test('claims one notification with only active staff and constrains FCM devices to staff', async () => {
  const f = fixture();
  await f.run();
  expect(f.cooperative.findMany).toHaveBeenCalledWith({
    where: { rooms: { some: {} }, users: { some: { role: 'STAFF', isActive: true } } },
    select: { id: true },
  });
  expect(f.tx.user.findMany).toHaveBeenCalledWith({
    where: { coopId: 'coop-1', role: 'STAFF', isActive: true },
    select: { id: true },
  });
  expect(f.tx.notificationRecipient.createMany).toHaveBeenCalledWith({
    data: [{ notificationId: temperatureReminderId('coop-1', now), userId: 'coop-1-staff' }],
  });
  expect(f.deliver.mock.calls[0]?.[1]).toEqual({
    type: 'temperature_reminder',
    reminder_hour: now.toISOString(),
  });
  expect(f.deliver.mock.calls[0]?.[2]).toEqual({
    recipientRole: 'STAFF',
    androidOnly: true,
    ttlMs: 3600000,
    collapseKey: 'segarlaut-temperature-reminder',
  });
});

test('concurrent instances and repeated runs do not send the same hourly reminder twice', async () => {
  const f = fixture();
  await Promise.all([f.run(), f.run()]);
  await f.run();
  expect(f.rows.size).toBe(1);
  expect(f.deliver).toHaveBeenCalledTimes(1);
  expect(f.tx.notificationRecipient.createMany).toHaveBeenCalledTimes(1);
  await f.run(new Date(now.getTime() + 3600000));
  expect(f.rows.size).toBe(2);
  expect(f.deliver).toHaveBeenCalledTimes(2);
});

test('does not create or send a reminder after eligible staff disappear', async () => {
  const f = fixture();
  f.tx.user.findMany.mockResolvedValue([]);
  await f.run();
  expect(f.rows.size).toBe(0);
  expect(f.deliver).not.toHaveBeenCalled();
});

test('records an interrupted delivery as unknown, avoids replay, and continues other coops', async () => {
  const f = fixture(['coop-1', 'coop-2']);
  f.deliver.mockRejectedValueOnce(new Error('interrupted'));
  await f.run();
  expect(f.rows.get(temperatureReminderId('coop-1', now))?.deliveryStatus).toBe('unknown');
  expect(f.rows.get(temperatureReminderId('coop-2', now))?.deliveryStatus).toBe('sent');
  await f.run();
  expect(f.deliver).toHaveBeenCalledTimes(2);
  expect(f.logger.error).toHaveBeenCalledTimes(1);
});

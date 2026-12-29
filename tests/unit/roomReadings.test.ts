import { afterAll, beforeAll, describe, expect, it, mock } from 'bun:test';
import { roomReadingsRange } from '../../src/routes/roomReadingsQuery';

const room = {
  id: 'room-1',
  coopId: 'coop-1',
  name: 'Cold Storage',
  idealTempC: 0,
  maxTempC: 4,
  status: 'GREEN' as const,
};
const user = {
  id: 'manager-1',
  coopId: 'coop-1',
  name: 'Manager',
  email: 'manager@example.com',
  passwordHash: 'unused',
  isActive: true,
  tokenVersion: 0,
  role: 'MANAGER' as const,
  createdAt: new Date(),
};
const reading = {
  id: 'reading-1',
  roomId: room.id,
  tempC: 5,
  source: 'sensor',
  recordedAt: new Date('2026-12-28T01:00:00Z'),
};
const db = {
  user: { findFirst: mock() },
  room: { findFirst: mock() },
  temperatureReading: { findMany: mock(), count: mock() },
  $transaction: mock(async (operations: Promise<unknown>[]) => Promise.all(operations)),
};
mock.module('../../src/db', () => ({ prisma: db }));
const { buildApp } = await import('../../src/app');
let app: Awaited<ReturnType<typeof buildApp>>;
let headers: { authorization: string };
function database() {
  db.user.findFirst.mockReset().mockResolvedValue(user);
  db.room.findFirst.mockReset().mockResolvedValue(room);
  db.temperatureReading.findMany.mockReset().mockResolvedValue([reading]);
  db.temperatureReading.count.mockReset().mockResolvedValue(1);
  db.$transaction.mockClear();
  return {
    findRoom: db.room.findFirst,
    findMany: db.temperatureReading.findMany,
    count: db.temperatureReading.count,
  };
}
beforeAll(async () => {
  app = await buildApp({ logger: false });
  await app.ready();
  headers = {
    authorization: 'Bearer ' + app.jwt.sign({ sub: user.id, coopId: user.coopId, role: user.role }),
  };
});
afterAll(async () => {
  await app.close();
});

function dbUserStaff() {
  db.user.findFirst.mockResolvedValue({ ...user, role: 'STAFF' });
}

describe('temperature history HTTP contract without database or providers', () => {
  it('accepts timezone offsets, scopes the room, and paginates the same filtered range', async () => {
    const db = database();
    db.count.mockResolvedValue(3);
    const query = new URLSearchParams({
      from: '2026-12-28T07:00:00+07:00',
      to: '2026-12-29T07:00:00+07:00',
      page: '2',
      page_size: '1',
      search: 'sensor',
    });
    const response = await app.inject({ url: '/api/rooms/room-1/readings?' + query, headers });
    expect(response.statusCode).toBe(200);
    expect(db.findRoom).toHaveBeenCalledWith({ where: { id: room.id, coopId: user.coopId } });
    const where = {
      roomId: room.id,
      recordedAt: { gte: new Date('2026-12-28T00:00:00Z'), lt: new Date('2026-12-29T00:00:00Z') },
      source: { contains: 'sensor', mode: 'insensitive' },
    };
    expect(db.findMany).toHaveBeenCalledWith({
      where,
      take: 1,
      skip: 1,
      orderBy: [{ recordedAt: 'asc' }, { id: 'asc' }],
    });
    expect(db.count).toHaveBeenCalledWith({ where });
    expect(response.json()).toMatchObject({
      from: '2026-12-28T00:00:00.000Z',
      to: '2026-12-29T00:00:00.000Z',
      data: [{ id: reading.id, temp_c: 5, above_limit: true }],
      meta: { page: 2, page_size: 1, total: 3, total_page: 3 },
    });
  });
  it('keeps the 24-hour default compatible with existing clients', async () => {
    const db = database();
    const response = await app.inject({ url: '/api/rooms/room-1/readings', headers });
    expect(response.statusCode).toBe(200);
    const body = response.json();
    expect(Date.parse(body.to) - Date.parse(body.from)).toBe(86400000);
    expect(db.findMany.mock.calls[0]?.[0]).toMatchObject({ take: 2000, skip: 0 });
  });
  it('rejects malformed, reversed, zero-length, or oversized ranges before reading rooms', async () => {
    const db = database();
    const cases: Record<string, string>[] = [
      { from: 'yesterday' },
      { from: '2026-12-29T00:00:00' },
      { from: '2026-12-29T00:00:00Z', to: '2026-12-28T00:00:00Z' },
      { from: '2026-12-29T00:00:00Z', to: '2026-12-29T00:00:00Z' },
      { from: '2026-11-01T00:00:00Z', to: '2026-12-29T00:00:00Z' },
    ];
    for (const query of cases) {
      const response = await app.inject({
        url: '/api/rooms/room-1/readings?' + new URLSearchParams(query),
        headers,
      });
      expect(response.statusCode).toBe(400);
    }
    expect(db.findRoom).not.toHaveBeenCalled();
    expect(db.findMany).not.toHaveBeenCalled();
  });
  it('does not query readings for a room outside the cooperative', async () => {
    const db = database();
    db.findRoom.mockResolvedValue(null);
    const response = await app.inject({ url: '/api/rooms/other-room/readings', headers });
    expect(response.statusCode).toBe(404);
    expect(db.findMany).not.toHaveBeenCalled();
  });
  it('keeps history restricted to managers', async () => {
    const db = database();
    dbUserStaff();
    const response = await app.inject({ url: '/api/rooms/room-1/readings', headers });
    expect(response.statusCode).toBe(403);
    expect(db.findRoom).not.toHaveBeenCalled();
  });
  it('documents from and to in OpenAPI', async () => {
    const spec = (await app.inject({ url: '/docs/json' })).json();
    const params = spec.paths['/api/rooms/{id}/readings'].get.parameters;
    expect(params.find((value: { name: string }) => value.name === 'from')).toMatchObject({
      in: 'query',
      required: false,
    });
    expect(params.find((value: { name: string }) => value.name === 'to')).toMatchObject({
      in: 'query',
      required: false,
    });
  });
});

it('resolves partial bounds and accepts the exact 31-day limit', () => {
  const now = new Date('2026-12-29T00:00:00Z');
  expect(roomReadingsRange({ to: now.toISOString() })).toEqual({
    from: new Date('2026-12-28T00:00:00Z'),
    to: now,
  });
  expect(roomReadingsRange({ from: '2026-12-22T00:00:00Z' }, now).to).toEqual(now);
  expect(roomReadingsRange({ from: '2026-11-28T00:00:00Z' }, now).from).toEqual(
    new Date('2026-11-28T00:00:00Z'),
  );
});

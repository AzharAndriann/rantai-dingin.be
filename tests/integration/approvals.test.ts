import { afterAll, beforeAll, describe, expect, it } from 'bun:test';
import { randomUUID } from 'node:crypto';
import { prisma } from '../../src/db';
import { runToolFromAgent } from '../../src/agent/executor';
import { approve, reject } from '../../src/services/approvals';
import { buildApp } from '../../src/app';
import { publish } from '../../src/lib/sse';
import { env } from '../../src/env';

// Plain `bun test` also runs these tests only when a separate test DB is configured.
const integration = process.env.TEST_DATABASE_URL ? describe : describe.skip;
const suffix = randomUUID();
const coopId = `test-${suffix}`;
const otherCoopId = `test-other-${suffix}`;
const managerId = `manager-${suffix}`;
const staffId = `staff-${suffix}`;
const roomId = `room-${suffix}`;
const speciesId = `species-${suffix}`;
const meta = {
  alasan: 'Pengujian gerbang persetujuan stok',
  dampak_rupiah: 1000,
  alternatif: ['Periksa ulang'],
};

integration('API dan persetujuan dengan PostgreSQL sungguhan', () => {
  let app: Awaited<ReturnType<typeof buildApp>>;
  beforeAll(async () => {
    await prisma.$connect();
    await prisma.cooperative.createMany({
      data: [
        { id: coopId, name: 'Integration Test' },
        { id: otherCoopId, name: 'Other Tenant' },
      ],
    });
    const passwordHash = await Bun.password.hash('integration-password', { algorithm: 'argon2id' });
    await prisma.user.createMany({
      data: [
        {
          id: managerId,
          coopId,
          email: `manager-${suffix}@example.test`,
          name: 'Manager',
          role: 'MANAGER',
          passwordHash,
        },
        {
          id: staffId,
          coopId,
          email: `staff-${suffix}@example.test`,
          name: 'Staff',
          role: 'STAFF',
          passwordHash,
        },
      ],
    });
    await prisma.room.create({ data: { id: roomId, coopId, name: 'Test Room' } });
    await prisma.fishSpecies.create({
      data: {
        id: speciesId,
        name: `Test Fish ${suffix}`,
        baseShelfLifeHours: 72,
        referencePricePerKg: 10000,
      },
    });
    app = await buildApp({ logger: false });
  });
  afterAll(async () => {
    await app?.close();
    // Remove only this run's fixtures. Never reset or truncate a database.
    await prisma.$transaction(async (tx) => {
      await tx.chatMessage.deleteMany({ where: { userId: { in: [managerId, staffId] } } });
      await tx.approval.deleteMany({ where: { coopId: { in: [coopId, otherCoopId] } } });
      await tx.activityLog.deleteMany({ where: { coopId: { in: [coopId, otherCoopId] } } });
      await tx.offer.deleteMany({ where: { batch: { coopId } } });
      await tx.batch.deleteMany({ where: { coopId } });
      await tx.room.deleteMany({ where: { coopId } });
      await tx.buyer.deleteMany({ where: { coopId } });
      await tx.agentRun.deleteMany({ where: { coopId } });
      await tx.user.deleteMany({ where: { coopId } });
      await tx.cooperative.deleteMany({ where: { id: { in: [coopId, otherCoopId] } } });
      await tx.fishSpecies.deleteMany({ where: { id: speciesId } });
    });
    await prisma.$disconnect();
  });
  async function batch() {
    const id = randomUUID();
    return prisma.batch.create({
      data: {
        id,
        code: `TEST-${id}`,
        coopId,
        roomId,
        speciesId,
        fishermanName: 'Fixture',
        weightKg: 10,
      },
    });
  }
  async function proposal(batchId: string) {
    const result = await runToolFromAgent(
      'buang_stok',
      { batchId, ...meta },
      { coopId, actorType: 'AGENT' },
    );
    expect(result).toHaveProperty('id_persetujuan');
    return (result as { id_persetujuan: string }).id_persetujuan;
  }
  function headers() {
    return { authorization: `Bearer ${app.jwt.sign({ sub: managerId, coopId, role: 'MANAGER' })}` };
  }
  function expectSnakeCase(value: unknown) {
    if (Array.isArray(value)) {
      for (const item of value) expectSnakeCase(item);
      return;
    }
    if (value === null || typeof value !== 'object') return;
    for (const [key, item] of Object.entries(value)) {
      expect(key).toMatch(/^[a-z][a-z0-9_]*$/);
      expectSnakeCase(item);
    }
  }
  it('agen hanya membuat PENDING; Batch tetap IN_STORAGE', async () => {
    const item = await batch();
    const id = await proposal(item.id);
    expect((await prisma.batch.findUniqueOrThrow({ where: { id: item.id } })).status).toBe(
      'IN_STORAGE',
    );
    expect((await prisma.approval.findUniqueOrThrow({ where: { id } })).status).toBe('PENDING');
  });
  it('usulan serentak dideduplikasi oleh unique index PostgreSQL', async () => {
    const item = await batch();
    const ids = await Promise.all(Array.from({ length: 8 }, () => proposal(item.id)));
    expect(new Set(ids).size).toBe(1);
    expect(
      await prisma.approval.count({ where: { coopId, batchId: item.id, status: 'PENDING' } }),
    ).toBe(1);
  });
  it('koperasi lain tidak dapat mengusulkan tindakan pada batch ini', async () => {
    const item = await batch();
    await expect(
      runToolFromAgent(
        'buang_stok',
        { batchId: item.id, ...meta },
        { coopId: otherCoopId, actorType: 'AGENT' },
      ),
    ).rejects.toThrow();
  });
  it('staf tidak dapat menyetujui, termasuk lewat HTTP', async () => {
    const item = await batch();
    const id = await proposal(item.id);
    await expect(approve(id, coopId, staffId)).rejects.toThrow('Hanya pengelola.');
    const token = app.jwt.sign({ sub: staffId, coopId, role: 'STAFF' });
    const response = await app.inject({
      method: 'POST',
      url: `/api/approvals/${id}/approve`,
      headers: { authorization: `Bearer ${token}` },
      payload: {},
    });
    expect(response.statusCode).toBe(403);
  });
  it('klik setuju ganda hanya mengeksekusi satu kali', async () => {
    const item = await batch();
    const id = await proposal(item.id);
    const results = await Promise.allSettled([
      approve(id, coopId, managerId),
      approve(id, coopId, managerId),
    ]);
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect((await prisma.batch.findUniqueOrThrow({ where: { id: item.id } })).status).toBe(
      'DISCARDED',
    );
    expect((await prisma.approval.findUniqueOrThrow({ where: { id } })).status).toBe('EXECUTED');
    expect(
      await prisma.activityLog.count({
        where: { coopId, action: 'approval_executed', batchId: item.id },
      }),
    ).toBe(1);
  });
  it('penolakan mencatat alasan tanpa mengubah stok', async () => {
    const item = await batch();
    const id = await proposal(item.id);
    const result = await reject(id, coopId, managerId, 'Periksa mutu secara manual dahulu');
    expect(result.status).toBe('REJECTED');
    expect(result.rejectionReason).toContain('manual');
    expect((await prisma.batch.findUniqueOrThrow({ where: { id: item.id } })).status).toBe(
      'IN_STORAGE',
    );
  });
  it('editedParams tidak boleh mengganti target persetujuan', async () => {
    const item = await batch();
    const other = await batch();
    const id = await proposal(item.id);
    await expect(approve(id, coopId, managerId, { batchId: other.id })).rejects.toThrow(
      'Target usulan',
    );
    expect((await prisma.approval.findUniqueOrThrow({ where: { id } })).status).toBe('PENDING');
  });
  it('eksekusi gagal tidak menyisakan mutasi batch setengah jadi', async () => {
    const item = await batch();
    const id = await proposal(item.id);
    await prisma.batch.update({ where: { id: item.id }, data: { status: 'SOLD' } });
    await expect(approve(id, coopId, managerId)).rejects.toThrow();
    expect((await prisma.approval.findUniqueOrThrow({ where: { id } })).status).toBe('FAILED');
    expect((await prisma.batch.findUniqueOrThrow({ where: { id: item.id } })).status).toBe('SOLD');
  });
  it('login mengembalikan coop_id dan token yang dapat dipakai pada rute login', async () => {
    const login = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: {
        email: `manager-${suffix}@example.test`,
        password: 'integration-password',
      },
    });
    expect(login.statusCode).toBe(200);
    const result = login.json();
    expect(result.user.coop_id).toBe(coopId);
    expect(result.user.coopId).toBeUndefined();
    expectSnakeCase(result);
    const rooms = await app.inject({
      url: '/api/rooms',
      headers: { authorization: `Bearer ${result.token}` },
    });
    expect(rooms.statusCode).toBe(200);
    expect(rooms.json()[0].coop_id).toBe(coopId);
  });
  it('batch menerima snake_case dan menyimpan field internal dengan benar', async () => {
    const code = `HTTP-${randomUUID()}`;
    const received = new Date(Date.now() - 60000).toISOString();
    const response = await app.inject({
      method: 'POST',
      url: '/api/batches',
      headers: headers(),
      payload: {
        code,
        species_id: speciesId,
        room_id: roomId,
        fisherman_name: 'Pak Budi',
        weight_kg: 12.5,
        received_at: received,
        photo_key: `${coopId}/FishABC.webp`,
      },
    });
    expect(response.statusCode).toBe(201);
    const result = response.json();
    expect(result.species_id).toBe(speciesId);
    expect(result.weight_kg).toBe(12.5);
    expect(result.received_at).toBe(received);
    expect(result.photo_url).toBe(`${coopId}/FishABC.webp`);
    expectSnakeCase(result);
    const stored = await prisma.batch.findUniqueOrThrow({ where: { code } });
    expect(stored.speciesId).toBe(speciesId);
    expect(stored.fishermanName).toBe('Pak Budi');
    expect(stored.weightKg).toBe(12.5);
  });
  it('ingest menerima room_id/temp_c dan mengembalikan status_changed', async () => {
    const response = await app.inject({
      method: 'POST',
      url: '/api/ingest/temperature',
      headers: { 'x-device-key': env.DEVICE_API_KEY },
      payload: {
        room_id: roomId,
        temp_c: 6,
        recorded_at: new Date().toISOString(),
        source: 'ESP32',
      },
    });
    expect(response.statusCode).toBe(201);
    expect(response.json().status_changed).toBe(true);
    expect(response.json().status).toBe('RED');
    expectSnakeCase(response.json());
    const rooms = await app.inject({ url: '/api/rooms', headers: headers() });
    expect(rooms.json()[0].readings[0].temp_c).toBe(6);
    expectSnakeCase(rooms.json());
  });
  it('edited_params.price_per_kg dieksekusi dan metadata proposal tetap valid', async () => {
    const item = await batch();
    const result = await runToolFromAgent(
      'jual_diskon',
      { batchId: item.id, pricePerKg: 30000, ...meta },
      { coopId, actorType: 'AGENT' },
    );
    const id = (result as { id_persetujuan: string }).id_persetujuan;
    const response = await app.inject({
      method: 'POST',
      url: `/api/approvals/${id}/approve`,
      headers: headers(),
      payload: { edited_params: { price_per_kg: 25000, dampak_rupiah: -200000 } },
    });
    expect(response.statusCode).toBe(200);
    const output = response.json();
    expect(output.final_params.price_per_kg).toBe(25000);
    expect(output.final_params.dampak_rupiah).toBe(-200000);
    expect(output.proposed_params.batch_id).toBe(item.id);
    expect(output.result.price_per_kg).toBe(25000);
    expectSnakeCase(output);
    expect((await prisma.batch.findUniqueOrThrow({ where: { id: item.id } })).soldPricePerKg).toBe(
      25000,
    );
  });
  it('target batch_id pada edited_params tetap tidak dapat diganti', async () => {
    const item = await batch();
    const id = await proposal(item.id);
    const response = await app.inject({
      method: 'POST',
      url: `/api/approvals/${id}/approve`,
      headers: headers(),
      payload: { edited_params: { batch_id: 'other-batch' } },
    });
    expect(response.statusCode).toBe(400);
    expect((await prisma.approval.findUniqueOrThrow({ where: { id } })).status).toBe('PENDING');
  });
  it('body camelCase lama ditolak agar tidak diam-diam mengabaikan edit pengguna', async () => {
    const item = await batch();
    const id = await proposal(item.id);
    for (const payload of [
      { editedParams: { alasan: 'Perubahan dari manager' } },
      { edited_params: { batchId: 'other-batch' } },
    ]) {
      const response = await app.inject({
        method: 'POST',
        url: `/api/approvals/${id}/approve`,
        headers: headers(),
        payload,
      });
      expect(response.statusCode).toBe(400);
    }
    const ingest = await app.inject({
      method: 'POST',
      url: '/api/ingest/temperature',
      headers: { 'x-device-key': env.DEVICE_API_KEY },
      payload: { roomId, tempC: 6 },
    });
    expect(ingest.statusCode).toBe(400);
    const upload = await app.inject({
      method: 'POST',
      url: '/api/batches/photo-upload',
      headers: headers(),
      payload: { mimeType: 'image/jpeg' },
    });
    expect(upload.statusCode).toBe(400);
    expect((await prisma.approval.findUniqueOrThrow({ where: { id } })).status).toBe('PENDING');
  });
  it('seluruh endpoint daftar dan laporan mengembalikan snake_case hingga JSON bersarang', async () => {
    await prisma.chatMessage.create({
      data: { userId: managerId, role: 'user', content: 'Preserve TextCase' },
    });
    await prisma.agentRun.create({
      data: {
        coopId,
        trigger: 'test',
        status: 'completed',
        steps: [{ toolName: 'baca_suhu', output: { roomId, tempC: 6 } }],
      },
    });
    for (const url of [
      '/api/rooms',
      '/api/batches',
      '/api/batches/species',
      '/api/approvals',
      '/api/activity',
      '/api/chat',
      '/api/reports/daily',
      '/api/reports/agent-runs',
    ]) {
      const response = await app.inject({ url, headers: headers() });
      expect(response.statusCode).toBe(200);
      expectSnakeCase(response.json());
    }
    const runs = (await app.inject({ url: '/api/reports/agent-runs', headers: headers() })).json();
    expect(runs[0].steps[0].tool_name).toBe('baca_suhu');
    expect(runs[0].steps[0].output.room_id).toBe(roomId);
  });
  it('payload SSE memakai snake_case sambil mempertahankan nama event dan nilai', async () => {
    const address = await app.listen({ host: '127.0.0.1', port: 0 });
    const abort = new AbortController();
    const timeout = setTimeout(() => abort.abort(), 4000);
    let reader: ReadableStreamDefaultReader<Uint8Array> | undefined;
    try {
      const response = await fetch(`${address}/api/events`, {
        headers: headers(),
        signal: abort.signal,
      });
      expect(response.status).toBe(200);
      reader = response.body!.getReader();
      const decoder = new TextDecoder();
      expect(decoder.decode((await reader.read()).value)).toContain('event: ready');
      publish(coopId, 'temperature', {
        roomId,
        tempC: 6,
        reading: { recordedAt: new Date('2026-12-11T00:00:00Z') },
        source: 'ESP32',
      });
      let text = '';
      while (!text.includes('\n\n')) text += decoder.decode((await reader.read()).value);
      expect(text).toContain('event: temperature');
      const event = JSON.parse(text.split('data: ')[1]!.split('\n')[0]!);
      expect(event.data.room_id).toBe(roomId);
      expect(event.data.reading.recorded_at).toBe('2026-12-11T00:00:00.000Z');
      expect(event.data.source).toBe('ESP32');
      expectSnakeCase(event);
    } finally {
      clearTimeout(timeout);
      abort.abort();
      await reader?.cancel().catch(() => {});
    }
  });
});

import { afterAll, beforeAll, describe, expect, it } from 'bun:test';
import { randomUUID } from 'node:crypto';
import { prisma } from '../../src/db';
import { runToolFromAgent } from '../../src/agent/executor';
import { approve, reject } from '../../src/services/approvals';
import { buildApp } from '../../src/app';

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

integration('Persetujuan dengan PostgreSQL sungguhan', () => {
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
});

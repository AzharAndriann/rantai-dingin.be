import { describe, expect, it, mock } from 'bun:test';
import {
  createAgentExecutor,
  type ExecutorDependencies,
  type Proposal,
} from '../../src/agent/executor';
import { toolRegistry, toolDeclarations } from '../../src/agent/tools';
import type { ToolContext } from '../../src/agent/tools/types';

const ctx: ToolContext = { coopId: 'coop-a', actorType: 'AGENT' };
const meta = {
  alasan: 'Suhu meningkat dan stok perlu ditinjau',
  dampak_rupiah: -100000,
  alternatif: ['Perbaiki pendinginan'],
};

function harness() {
  const handler = mock(async () => ({ done: true }));
  const proposals: Proposal[] = [];
  const deps: ExecutorDependencies = {
    registry: new Map([...toolRegistry].map(([name, tool]) => [name, { ...tool, handler }])),
    propose: mock(async (proposal) => {
      proposals.push(proposal);
      return { id: 'approval-1' };
    }),
    log: mock(async () => {}),
    notifyMedium: mock(async () => {}),
  };
  return { run: createAgentExecutor(deps), deps, handler, proposals };
}

describe('Gerbang persetujuan', () => {
  it('semua HIGH wajib memerlukan persetujuan dan tepat empat tool berisiko tinggi', () => {
    const high = [...toolRegistry.values()].filter((t) => t.risk === 'HIGH');
    expect(high.every((t) => t.requiresApproval)).toBe(true);
    expect(high.map((t) => t.name).sort()).toEqual([
      'buang_stok',
      'jual_diskon',
      'kirim_penawaran',
      'terima_tawaran',
    ]);
    expect([...toolRegistry.values()].filter((t) => t.requiresApproval)).toHaveLength(4);
    expect(toolRegistry.size).toBe(14);
  });
  for (const [name, args] of [
    ['buang_stok', { batchId: 'batch-1' }],
    ['jual_diskon', { batchId: 'batch-1', pricePerKg: 30000 }],
    ['kirim_penawaran', { offerId: 'offer-1' }],
    ['terima_tawaran', { offerId: 'offer-1' }],
  ] as const) {
    it(`${name} hanya membuat usulan; handler tidak dijalankan`, async () => {
      const test = harness();
      const result = await test.run(
        name,
        { ...args, ...meta, requiresApproval: false, approved: true },
        ctx,
      );
      expect(result).toEqual({ status: 'pending_approval', id_persetujuan: 'approval-1' });
      expect(test.handler).not.toHaveBeenCalled();
      expect(test.proposals).toHaveLength(1);
      expect(test.deps.propose).toHaveBeenCalledWith(test.proposals[0], ctx);
    });
  }
  it('menolak argumen HIGH yang tidak lengkap tanpa efek samping', async () => {
    const test = harness();
    expect(await test.run('buang_stok', { batchId: 'batch-1' }, ctx)).toHaveProperty('error');
    expect(test.proposals).toHaveLength(0);
    expect(test.handler).not.toHaveBeenCalled();
  });
  it('jalur agen tetap memerlukan persetujuan meskipun konteks bertipe USER', async () => {
    const test = harness();
    await test.run(
      'buang_stok',
      { batchId: 'batch-1', ...meta },
      { ...ctx, actorType: 'USER', userId: 'manager' },
    );
    expect(test.handler).not.toHaveBeenCalled();
    expect(test.proposals).toHaveLength(1);
  });
  it('HIGH dengan flag salah tetap tidak pernah dieksekusi', async () => {
    const test = harness();
    test.deps.registry.set('buang_stok', {
      ...toolRegistry.get('buang_stok')!,
      handler: test.handler,
      requiresApproval: false,
    });
    await test.run('buang_stok', { batchId: 'batch-1', ...meta }, ctx);
    expect(test.handler).not.toHaveBeenCalled();
    expect(test.proposals).toHaveLength(1);
  });
  it('perubahan alasan tidak menghasilkan kunci deduplikasi baru', async () => {
    const test = harness();
    await test.run('kirim_penawaran', { offerId: 'offer-1', ...meta }, ctx);
    await test.run(
      'kirim_penawaran',
      { offerId: 'offer-1', ...meta, alasan: 'Alasan berbeda tetapi aksi sama' },
      ctx,
    );
    expect(test.proposals[0]!.dedupeKey).toBe(test.proposals[1]!.dedupeKey);
  });
  it('LOW langsung dijalankan dan dicatat', async () => {
    const test = harness();
    await test.run('baca_suhu', {}, ctx);
    expect(test.handler).toHaveBeenCalledTimes(1);
    expect(test.deps.log).toHaveBeenCalledTimes(1);
    expect(test.proposals).toHaveLength(0);
  });
  it('MEDIUM dijalankan, dicatat, dan diberitahukan', async () => {
    const test = harness();
    await test.run('ubah_prioritas_jual', { batchId: 'batch-1', priorityRank: 1 }, ctx);
    expect(test.handler).toHaveBeenCalledTimes(1);
    expect(test.deps.notifyMedium).toHaveBeenCalledTimes(1);
  });
  it('tool tak dikenal tidak menjalankan handler', async () => {
    const test = harness();
    expect(await test.run('runApprovedTool', {}, ctx)).toHaveProperty('error');
    expect(test.handler).not.toHaveBeenCalled();
  });
  it('Gemini hanya menerima deklarasi parameter; jalur persetujuan tidak diekspos', () => {
    const declarations = toolDeclarations();
    expect(declarations).toHaveLength(14);
    expect(declarations.some((d) => d.name === 'runApprovedTool')).toBe(false);
    for (const declaration of declarations) {
      expect(declaration.parametersJsonSchema).toBeDefined();
      expect(declaration).not.toHaveProperty('handler');
      expect(declaration).not.toHaveProperty('requiresApproval');
    }
  });
});

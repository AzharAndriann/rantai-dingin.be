import { z } from 'zod';
import type { FunctionDeclaration } from '@google/genai';
import { prisma } from '../../db';
import { ApiError, required } from '../../lib/errors';
import { batchInput } from '../../routes/schemas';
import { createBatch } from '../../services/batches';
import { assessQuality } from '../../services/quality';
import { refreshBatch } from '../../services/shelfLife';
import { notify } from '../../services/notify';
import { buildReport } from '../../services/reports';
import { defineTool, proposalMeta, type ToolContext } from './types';

const batchIdSchema = z.object({ batchId: z.string().min(1) });
const price = z.number().int().positive().max(100000000);
const saleSchema = proposalMeta.extend({ batchId: z.string().min(1), pricePerKg: price });

async function activeBatch(id: string, ctx: ToolContext) {
  return required(
    await (ctx.db ?? prisma).batch.findFirst({
      where: { id, coopId: ctx.coopId, status: 'IN_STORAGE' },
      include: { species: true },
    }),
    'Batch aktif tidak ditemukan.',
  );
}

async function sell(args: z.infer<typeof saleSchema>, ctx: ToolContext) {
  const db = ctx.db ?? prisma;
  const batch = await activeBatch(args.batchId, ctx);
  const changed = await db.batch.updateMany({
    where: { id: batch.id, coopId: ctx.coopId, status: 'IN_STORAGE' },
    data: { status: 'SOLD', soldPricePerKg: args.pricePerKg, soldAt: new Date() },
  });
  if (!changed.count) throw new ApiError(409, 'Batch sudah tidak tersedia.');
  return { batchId: batch.id, status: 'SOLD', pricePerKg: args.pricePerKg };
}

const defs = [
  defineTool({
    name: 'catat_batch',
    description: 'Catat batch masuk. Gunakan ID ruang dan spesies yang sah.',
    risk: 'LOW',
    requiresApproval: false,
    schema: batchInput,
    handler: createBatch,
  }),
  defineTool({
    name: 'nilai_mutu_foto',
    description: 'Estimasi mutu visual foto batch; bukan penetapan keamanan pangan.',
    risk: 'LOW',
    requiresApproval: false,
    schema: batchIdSchema,
    handler: (args, ctx) => assessQuality(ctx.coopId, args.batchId, ctx),
  }),
  defineTool({
    name: 'baca_suhu',
    description: 'Baca ruang dan suhu terakhir koperasi.',
    risk: 'LOW',
    requiresApproval: false,
    schema: z.object({ roomId: z.string().optional() }),
    handler: (args, ctx) =>
      prisma.room.findMany({
        where: { coopId: ctx.coopId, id: args.roomId },
        include: { readings: { orderBy: { recordedAt: 'desc' }, take: 1 } },
      }),
  }),
  defineTool({
    name: 'hitung_umur_simpan',
    description: 'Hitung estimasi sisa umur simpan memakai parameter demo.',
    risk: 'LOW',
    requiresApproval: false,
    schema: batchIdSchema,
    handler: (args, ctx) => refreshBatch(ctx.coopId, args.batchId),
  }),
  defineTool({
    name: 'cek_harga_pasar',
    description: 'Lihat harga referensi dari seed; bukan harga pasar realtime.',
    risk: 'LOW',
    requiresApproval: false,
    schema: z.object({ speciesId: z.string().min(1) }),
    handler: async (args) => ({
      source: 'demo_reference',
      species: required(await prisma.fishSpecies.findUnique({ where: { id: args.speciesId } })),
    }),
  }),
  defineTool({
    name: 'cari_pembeli',
    description: 'Cari pembeli dalam koperasi berdasarkan ID atau nama spesies.',
    risk: 'LOW',
    requiresApproval: false,
    schema: z.object({ species: z.string().min(1) }),
    handler: async (args, ctx) => {
      const species = await prisma.fishSpecies.findFirst({
        where: {
          OR: [{ id: args.species }, { name: { equals: args.species, mode: 'insensitive' } }],
        },
      });
      return prisma.buyer.findMany({
        where: {
          coopId: ctx.coopId,
          interestedSpecies: { hasSome: species ? [species.id, species.name] : [args.species] },
        },
      });
    },
  }),
  defineTool({
    name: 'susun_draf_penawaran',
    description: 'Simpan draf penawaran tanpa mengirim ke pembeli.',
    risk: 'LOW',
    requiresApproval: false,
    schema: z.object({
      batchId: z.string().min(1),
      buyerId: z.string().min(1),
      pricePerKg: price,
      message: z.string().min(1).max(4000),
    }),
    handler: async (args, ctx) => {
      await activeBatch(args.batchId, ctx);
      required(
        await prisma.buyer.findFirst({ where: { id: args.buyerId, coopId: ctx.coopId } }),
        'Pembeli tidak ditemukan.',
      );
      return prisma.offer.create({ data: args });
    },
  }),
  defineTool({
    name: 'buat_laporan',
    description: 'Susun ringkasan harian koperasi dalam zona Asia/Jakarta.',
    risk: 'LOW',
    requiresApproval: false,
    schema: z.object({}),
    handler: (_args, ctx) => buildReport(ctx.coopId),
  }),
  defineTool({
    name: 'kirim_peringatan_staf',
    description: 'Kirim notifikasi operasional kepada staf koperasi.',
    risk: 'MEDIUM',
    requiresApproval: false,
    schema: z.object({ message: z.string().min(3).max(1000) }),
    handler: (args, ctx) => notify(ctx.coopId, 'Peringatan SegarLaut', args.message),
  }),
  defineTool({
    name: 'ubah_prioritas_jual',
    description: 'Ubah urutan prioritas jual tanpa menjual stok.',
    risk: 'MEDIUM',
    requiresApproval: false,
    schema: z.object({
      batchId: z.string().min(1),
      priorityRank: z.number().int().min(1).max(100000),
    }),
    handler: async (args, ctx) => {
      await activeBatch(args.batchId, ctx);
      return prisma.batch.update({
        where: { id: args.batchId, coopId: ctx.coopId, status: 'IN_STORAGE' },
        data: { priorityRank: args.priorityRank },
      });
    },
  }),
  defineTool({
    name: 'kirim_penawaran',
    description:
      'Usulkan pengiriman penawaran. MVP hanya mencatat simulasi pengiriman; wajib persetujuan.',
    risk: 'HIGH',
    requiresApproval: true,
    schema: proposalMeta.extend({ offerId: z.string().min(1) }),
    describeAction: (args) => `Kirim penawaran ${args.offerId}`,
    handler: async (args, ctx) => {
      const db = ctx.db ?? prisma;
      const offer = required(
        await db.offer.findFirst({
          where: {
            id: args.offerId,
            batch: { coopId: ctx.coopId, status: 'IN_STORAGE' },
            buyer: { coopId: ctx.coopId },
            status: 'DRAFT',
          },
        }),
        'Draf penawaran tidak ditemukan.',
      );
      // No WhatsApp/email provider is specified. Never imply real delivery.
      const changed = await db.offer.updateMany({
        where: {
          id: offer.id,
          status: 'DRAFT',
          batch: { coopId: ctx.coopId, status: 'IN_STORAGE' },
        },
        data: { status: 'SENT', sentAt: new Date() },
      });
      if (!changed.count) throw new ApiError(409, 'Penawaran sudah berubah.');
      return {
        offer: await db.offer.findUniqueOrThrow({ where: { id: offer.id } }),
        delivery: 'SIMULATED',
        message: 'Pengiriman demo dicatat; pesan belum dikirim ke kanal eksternal.',
      };
    },
  }),
  defineTool({
    name: 'terima_tawaran',
    description: 'Usulkan penerimaan tawaran pembeli dan penjualan batch. Wajib persetujuan.',
    risk: 'HIGH',
    requiresApproval: true,
    schema: proposalMeta.extend({ offerId: z.string().min(1) }),
    describeAction: (args) => `Terima tawaran ${args.offerId}`,
    handler: async (args, ctx) => {
      const db = ctx.db ?? prisma;
      const offer = required(
        await db.offer.findFirst({
          where: {
            id: args.offerId,
            batch: { coopId: ctx.coopId },
            buyer: { coopId: ctx.coopId },
            status: { in: ['DRAFT', 'SENT'] },
          },
        }),
        'Tawaran tidak tersedia.',
      );
      await sell({ ...args, batchId: offer.batchId, pricePerKg: offer.pricePerKg }, ctx);
      return db.offer.update({ where: { id: offer.id }, data: { status: 'ACCEPTED' } });
    },
  }),
  defineTool({
    name: 'jual_diskon',
    description: 'Usulkan penjualan batch dengan harga diskon. Wajib persetujuan pengelola.',
    risk: 'HIGH',
    requiresApproval: true,
    schema: saleSchema,
    batchIdOf: (args) => args.batchId,
    describeAction: (args) => `Jual batch ${args.batchId} Rp${args.pricePerKg}/kg`,
    handler: sell,
  }),
  defineTool({
    name: 'buang_stok',
    description: 'Usulkan pembuangan stok. Wajib persetujuan pengelola.',
    risk: 'HIGH',
    requiresApproval: true,
    schema: proposalMeta.extend({ batchId: z.string().min(1) }),
    batchIdOf: (args) => args.batchId,
    describeAction: (args) => `Buang stok ${args.batchId}`,
    handler: async (args, ctx) => {
      const db = ctx.db ?? prisma;
      await activeBatch(args.batchId, ctx);
      const result = await db.batch.updateMany({
        where: { id: args.batchId, coopId: ctx.coopId, status: 'IN_STORAGE' },
        data: { status: 'DISCARDED', discardedAt: new Date() },
      });
      if (!result.count) throw new ApiError(409, 'Batch sudah tidak tersedia.');
      return { batchId: args.batchId, status: 'DISCARDED' };
    },
  }),
];

export const toolRegistry = new Map(defs.map((tool) => [tool.name, tool]));

export function toolDeclarations(): FunctionDeclaration[] {
  return defs.map((tool) => {
    const schema = z.toJSONSchema(tool.schema) as Record<string, unknown>;
    delete schema.$schema;
    return { name: tool.name, description: tool.description, parametersJsonSchema: schema };
  });
}

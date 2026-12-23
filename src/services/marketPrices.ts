import type { MarketPrice, Prisma } from '@prisma/client';
import { prisma } from '../db';
import { env } from '../env';
import { required } from '../lib/errors';
import {
  MARKET_PRICE_SOURCE,
  MARKET_PRICE_SOURCE_URL,
  marketDateAge,
  marketSpeciesKey,
} from './marketPriceProvider';
import { getMarketPriceSync } from './marketPriceSync';

export function marketPriceView(row: MarketPrice, now = new Date()) {
  const ageDays = marketDateAge(row.dataDate, now);
  return {
    id: row.id,
    source: row.source,
    sourceUrl: MARKET_PRICE_SOURCE_URL,
    speciesName: row.speciesName,
    port: row.port,
    province: row.province,
    regency: row.regency,
    dataDate: row.dataDate.toISOString().slice(0, 10),
    retrievedAt: row.retrievedAt,
    pricePerKg: Number(row.pricePerKg),
    volumeKg: Number(row.volumeKg),
    currency: 'IDR' as const,
    unit: 'kg' as const,
    marketLevel: 'PRODUCER' as const,
    ageDays,
    isStale: ageDays > env.MARKET_PRICE_MAX_AGE_DAYS || ageDays < 0,
  };
}

export function marketLocationWhere(search?: string): Prisma.MarketPriceWhereInput {
  return search
    ? {
        OR: [
          { port: { contains: search, mode: 'insensitive' } },
          { province: { contains: search, mode: 'insensitive' } },
          { regency: { contains: search, mode: 'insensitive' } },
        ],
      }
    : {};
}

export async function marketPriceStatus() {
  const state = await getMarketPriceSync();
  const interrupted =
    state?.status === 'RUNNING' && (!state.leaseUntil || state.leaseUntil <= new Date());
  return {
    enabled: env.MARKET_PRICE_SYNC_ENABLED,
    source: MARKET_PRICE_SOURCE,
    sourceUrl: MARKET_PRICE_SOURCE_URL,
    status: interrupted ? 'FAILED' : (state?.status ?? 'IDLE'),
    lastAttemptAt: state?.lastAttemptAt ?? null,
    lastSuccessAt: state?.lastSuccessAt ?? null,
    dataDate: state?.dataDate?.toISOString().slice(0, 10) ?? null,
    recordCount: state?.recordCount ?? 0,
    error: interrupted
      ? 'Sinkronisasi sebelumnya terputus; menunggu percobaan berikutnya.'
      : (state?.error ?? null),
    maxAgeDays: env.MARKET_PRICE_MAX_AGE_DAYS,
    isStale: !state?.dataDate || marketDateAge(state.dataDate) > env.MARKET_PRICE_MAX_AGE_DAYS,
    schedule: '06:00 Asia/Jakarta',
  };
}

export async function getSpeciesMarketPrices(
  speciesId: string,
  context: { search?: string; province?: string; port?: string } = {},
) {
  const species = required(
    await prisma.fishSpecies.findUnique({ where: { id: speciesId } }),
    'Spesies tidak ditemukan.',
  );
  const state = await getMarketPriceSync();
  const key = marketSpeciesKey(species.name);
  const where: Prisma.MarketPriceWhereInput = {
    source: MARKET_PRICE_SOURCE,
    dataDate: state?.dataDate ?? new Date(0),
    AND: [
      { OR: [{ speciesKey: key }, { speciesKey: { startsWith: key + ' ' } }] },
      marketLocationWhere(context.search),
      ...(context.province
        ? [{ province: { equals: context.province, mode: 'insensitive' as const } }]
        : []),
      ...(context.port ? [{ port: { contains: context.port, mode: 'insensitive' as const } }] : []),
    ],
  };
  const [rows, count] =
    state?.dataDate && key
      ? await prisma.$transaction([
          prisma.marketPrice.findMany({
            where,
            take: 50,
            orderBy: [{ province: 'asc' }, { port: 'asc' }, { id: 'asc' }],
          }),
          prisma.marketPrice.count({ where }),
        ])
      : [[], 0];
  const now = new Date();
  const quotes = rows.map((row) => ({
    ...marketPriceView(row, now),
    matchType: row.speciesKey === key ? ('EXACT_NAME' as const) : ('NAME_GROUP' as const),
  }));
  const warnings = [
    'Harga KKP adalah harga produsen per pelabuhan, bukan harga jual pasti atau harga pasar langsung.',
  ];
  if (!context.search && !context.port && !context.province)
    warnings.push(
      'Lokasi pasar belum ditentukan; pilih pelabuhan/wilayah yang sesuai sebelum menentukan harga.',
    );
  if (quotes.some((quote) => quote.matchType === 'NAME_GROUP'))
    warnings.push(
      'Sebagian nama ikan cocok sebagai kelompok nama; periksa spesies, mutu, bentuk produk, dan ukuran.',
    );
  if (count > quotes.length)
    warnings.push('Hasil dibatasi 50 baris; persempit lokasi untuk melihat acuan yang relevan.');
  if (quotes.some((quote) => quote.isStale))
    warnings.push(
      'Data sumber sudah lama. Jangan menyebutnya harga terkini atau otomatis memakainya sebagai dasar transaksi.',
    );
  if (!quotes.length)
    warnings.push(
      'Tidak ada data KKP yang cocok. Harga referensi spesies di bawah bukan harga pasar terkini.',
    );
  return {
    species: { id: species.id, name: species.name },
    source: MARKET_PRICE_SOURCE,
    sourceUrl: MARKET_PRICE_SOURCE_URL,
    marketLevel: 'PRODUCER' as const,
    status: !quotes.length
      ? ('UNAVAILABLE' as const)
      : quotes.some((quote) => quote.isStale)
        ? ('STALE' as const)
        : ('AVAILABLE' as const),
    quotes,
    totalQuotes: count,
    warnings,
    reference: {
      source: 'SPECIES_REFERENCE' as const,
      pricePerKg: species.referencePricePerKg,
      isMarketPrice: false as const,
    },
  };
}

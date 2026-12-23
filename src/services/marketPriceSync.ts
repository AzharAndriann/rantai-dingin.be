import { randomUUID } from 'node:crypto';
import cron from 'node-cron';
import type { FastifyBaseLogger } from 'fastify';
import { prisma } from '../db';
import { env } from '../env';
import { jakartaDate } from '../lib/time';
import {
  fetchMarketPriceSnapshot,
  MARKET_PRICE_SOURCE,
  MarketPriceImportError,
  marketSpeciesKey,
} from './marketPriceProvider';

const SYNC_ID = 'kkp_pipp_daily';
const RUN_MS = 120000;

export function getMarketPriceSync() {
  return prisma.marketPriceSync.findUnique({ where: { id: SYNC_ID } });
}

export async function syncMarketPrices(signal?: AbortSignal) {
  if (!env.MARKET_PRICE_SYNC_ENABLED) return { status: 'SKIPPED', reason: 'disabled' } as const;
  const token = randomUUID();
  const claim = await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT pg_advisory_xact_lock(17350, 3)::text`;
    const state = await tx.marketPriceSync.upsert({
      where: { id: SYNC_ID },
      create: { id: SYNC_ID },
      update: {},
    });
    const [clock] = await tx.$queryRaw<{ now: Date }[]>`SELECT clock_timestamp() AS now`;
    const now = clock!.now;
    if (state.leaseUntil && state.leaseUntil > now) return 'running';
    if (state.lastSuccessAt && jakartaDate(state.lastSuccessAt) === jakartaDate(now))
      return 'already_synced_today';
    if (state.lastAttemptAt && +now - +state.lastAttemptAt < 3600000) return 'cooldown';
    await tx.marketPriceSync.update({
      where: { id: SYNC_ID },
      data: {
        status: 'RUNNING',
        lastAttemptAt: now,
        runToken: token,
        leaseUntil: new Date(+now + RUN_MS + 60000),
        error: null,
      },
    });
    return null;
  });
  if (claim) return { status: 'SKIPPED', reason: claim } as const;
  const budget = AbortSignal.any([AbortSignal.timeout(RUN_MS), ...(signal ? [signal] : [])]);
  try {
    const snapshot = await fetchMarketPriceSnapshot(budget);
    budget.throwIfAborted();
    const dataDate = new Date(snapshot.date + 'T00:00:00Z');
    await prisma.$transaction(
      async (tx) => {
        await tx.$queryRaw`SELECT pg_advisory_xact_lock(17350, 3)::text`;
        const [clock] = await tx.$queryRaw<{ now: Date }[]>`SELECT clock_timestamp() AS now`;
        const now = clock!.now;
        const previous = await tx.marketPriceSync.findUnique({ where: { id: SYNC_ID } });
        if (previous?.dataDate && previous.dataDate > dataDate)
          throw new MarketPriceImportError(
            'Tanggal data KKP mundur. Cache harga yang lebih baru tetap disimpan.',
          );
        const saved = await tx.marketPriceSync.updateMany({
          where: { id: SYNC_ID, runToken: token, status: 'RUNNING', leaseUntil: { gt: now } },
          data: {
            status: 'SUCCEEDED',
            lastSuccessAt: now,
            dataDate,
            recordCount: snapshot.rows.length,
            error: null,
            runToken: null,
            leaseUntil: null,
          },
        });
        if (!saved.count)
          throw new MarketPriceImportError('Hak sinkronisasi harga sudah berakhir.');
        await tx.marketPrice.deleteMany({ where: { source: MARKET_PRICE_SOURCE, dataDate } });
        await tx.marketPrice.createMany({
          data: snapshot.rows.map((row) => ({
            id: MARKET_PRICE_SOURCE + ':' + snapshot.date + ':' + row.id,
            source: MARKET_PRICE_SOURCE,
            sourceRecordId: row.id,
            speciesName: row.nama_jenis_ikan,
            speciesKey: marketSpeciesKey(row.nama_jenis_ikan),
            port: row.pelabuhan_kedatangan,
            province: row.nama_propinsi,
            regency: row.nama_kabupaten_kota,
            dataDate,
            pricePerKg: row.avg_harga_produsen.toFixed(2),
            volumeKg: row.jml_ikan.toFixed(2),
            retrievedAt: now,
          })),
        });
      },
      { timeout: 20000 },
    );
    return {
      status: 'SUCCEEDED',
      imported_count: snapshot.rows.length,
      data_date: snapshot.date,
    } as const;
  } catch (error) {
    const message =
      error instanceof MarketPriceImportError
        ? error.message
        : budget.aborted
          ? 'Sinkronisasi harga dihentikan atau melewati batas waktu.'
          : 'Sinkronisasi harga gagal. Data terakhir tetap disimpan.';
    await prisma.marketPriceSync.updateMany({
      where: { id: SYNC_ID, runToken: token },
      data: { status: 'FAILED', error: message, runToken: null, leaseUntil: null },
    });
    return { status: 'FAILED', error: message } as const;
  }
}

export function startMarketPriceSchedule(logger: FastifyBaseLogger) {
  const shutdown = new AbortController();
  let pending: Promise<void> | undefined;
  const run = () => {
    if (pending || shutdown.signal.aborted || !env.MARKET_PRICE_SYNC_ENABLED) return pending;
    pending = syncMarketPrices(shutdown.signal)
      .then((result) => {
        if (result.status === 'FAILED')
          logger.warn({ error: result.error }, 'Market price sync failed');
        else if (result.status === 'SUCCEEDED') logger.info(result, 'Market prices synchronized');
      })
      .catch((error) => logger.error(error, 'Market price sync could not start'))
      .finally(() => {
        pending = undefined;
      });
    return pending;
  };
  // Do not delay HTTP startup on an external price feed.
  void run();
  const task = cron.schedule(
    '0 6 * * *',
    async () => {
      await run();
    },
    { timezone: 'Asia/Jakarta', noOverlap: true },
  );
  return async () => {
    shutdown.abort();
    await task.destroy();
    await pending;
  };
}

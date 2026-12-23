import { z } from 'zod';
import { setTimeout as delay } from 'node:timers/promises';
import { DAY_MS, jakartaDate } from '../lib/time';

export const MARKET_PRICE_SOURCE = 'KKP_PIPP';
export const MARKET_PRICE_SOURCE_URL = 'https://mi.kkp.go.id/data/pages/monitoring_pelabuhan';
const ENDPOINT = 'https://mi.kkp.go.id/data/api/harga_pelabuhan.php';
const MAX_PAGES = 50;
const MAX_ROWS = 5000;
const MAX_RESPONSE_BYTES = 2 * 1024 * 1024;

export class MarketPriceImportError extends Error {}

const numeric = (maximum: number, positive = false) =>
  z
    .union([z.number(), z.string().regex(/^\d+(?:\.\d+)?$/)])
    .transform(Number)
    .pipe(
      z
        .number()
        .finite()
        .min(positive ? 0.01 : 0)
        .max(maximum),
    );

const rowSchema = z.object({
  id: z.union([z.number().int().nonnegative(), z.string().regex(/^\d+$/)]).transform(String),
  pelabuhan_kedatangan: z.string().trim().min(1).max(200),
  nama_propinsi: z.string().trim().min(1).max(120),
  nama_kabupaten_kota: z.string().trim().min(1).max(160),
  nama_jenis_ikan: z.string().trim().min(1).max(160),
  tgl_bongkar: z.iso.date(),
  avg_harga_produsen: numeric(100000000, true),
  jml_ikan: numeric(1000000000000),
  tipe_data: z.literal('harian'),
});
const pageSchema = z.object({
  status: z.literal('success'),
  mode: z.literal('harian'),
  page: z.number().int().positive(),
  limit: z.number().int().min(1).max(100),
  total_rows: z.number().int().min(1).max(MAX_ROWS),
  total_pages: z.number().int().min(1).max(MAX_PAGES),
  active_date: z.iso.date().nullable().optional(),
  data: z.array(rowSchema).max(100),
});

export function marketSpeciesKey(name: string) {
  return name
    .normalize('NFKC')
    .toLocaleLowerCase('id-ID')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

export function marketDateAge(date: Date, now = new Date()) {
  return Math.floor(
    (Date.parse(jakartaDate(now)) - Date.parse(date.toISOString().slice(0, 10))) / DAY_MS,
  );
}

export function parseMarketPricePage(
  value: unknown,
  expectedPage: number,
  date?: string,
  now = new Date(),
) {
  const parsed = pageSchema.safeParse(value);
  if (!parsed.success)
    throw new MarketPriceImportError('Format data harga KKP tidak sesuai kontrak.');
  const result = parsed.data;
  const activeDate = date ?? result.active_date ?? result.data[0]?.tgl_bongkar;
  const expectedLength = Math.min(
    result.limit,
    result.total_rows - (result.page - 1) * result.limit,
  );
  if (
    result.page !== expectedPage ||
    !activeDate ||
    activeDate > jakartaDate(now) ||
    result.total_pages !== Math.ceil(result.total_rows / result.limit) ||
    expectedLength < 1 ||
    result.data.length !== expectedLength ||
    result.data.some(
      (row) => row.tgl_bongkar !== activeDate || !marketSpeciesKey(row.nama_jenis_ikan),
    )
  )
    throw new MarketPriceImportError('Tanggal atau pagination harga KKP tidak konsisten.');
  return { ...result, active_date: activeDate };
}

async function readJson(response: Response) {
  if (!response.ok || !response.body)
    throw new MarketPriceImportError('Sumber harga KKP belum dapat diakses.');
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let length = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      length += value.length;
      if (length > MAX_RESPONSE_BYTES)
        throw new MarketPriceImportError('Ukuran respons harga KKP melebihi batas.');
      chunks.push(value);
    }
    try {
      return JSON.parse(Buffer.concat(chunks).toString('utf8')) as unknown;
    } catch {
      throw new MarketPriceImportError('Respons harga KKP bukan JSON yang valid.');
    }
  } finally {
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}

export async function fetchMarketPriceSnapshot(signal: AbortSignal) {
  const rows: z.output<typeof rowSchema>[] = [];
  const ids = new Set<string>();
  let first: ReturnType<typeof parseMarketPricePage> | undefined;
  for (let page = 1; page <= MAX_PAGES; page++) {
    signal.throwIfAborted();
    const url = new URL(ENDPOINT);
    url.search = new URLSearchParams({
      action: 'list',
      mode: 'harian',
      page: String(page),
      limit: '100',
      ...(first ? { start_date: first.active_date, end_date: first.active_date } : {}),
    }).toString();
    let response: Response;
    try {
      response = await fetch(url, {
        redirect: 'error',
        headers: { Accept: 'application/json', 'User-Agent': 'SegarLaut/0.1 market-price-cache' },
        signal: AbortSignal.any([signal, AbortSignal.timeout(15000)]),
      });
    } catch {
      throw new MarketPriceImportError(
        'Koneksi ke sumber harga KKP gagal atau melewati batas waktu.',
      );
    }
    const result = parseMarketPricePage(await readJson(response), page, first?.active_date);
    if (first && (first.limit !== result.limit || first.total_rows !== result.total_rows))
      throw new MarketPriceImportError('Jumlah data KKP berubah selama sinkronisasi.');
    first ??= result;
    for (const row of result.data) {
      if (ids.has(row.id))
        throw new MarketPriceImportError('Data harga KKP memuat baris duplikat.');
      ids.add(row.id);
      rows.push(row);
    }
    if (page === result.total_pages) return { date: result.active_date, rows };
    await delay(300, undefined, { signal });
  }
  throw new MarketPriceImportError('Jumlah halaman harga KKP melebihi batas sinkronisasi.');
}

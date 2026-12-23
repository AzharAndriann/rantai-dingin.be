import { describe, expect, it } from 'bun:test';
import { marketDateAge, parseMarketPricePage } from '../../src/services/marketPriceProvider';

const now = new Date('2026-12-23T05:00:00Z');
const row = {
  id: 5245,
  pelabuhan_kedatangan: 'PPN. Tasik Agung',
  nama_propinsi: 'Jawa Tengah',
  nama_kabupaten_kota: 'Kab. Rembang',
  nama_jenis_ikan: 'Tongkol pisang-balaki',
  tgl_bongkar: '2026-12-14',
  avg_harga_produsen: '18000.25',
  jml_ikan: '47.00',
  tipe_data: 'harian',
};
const page = {
  status: 'success',
  mode: 'harian',
  page: 1,
  limit: 100,
  total_rows: 1,
  total_pages: 1,
  active_date: '2026-12-14',
  data: [row],
};

describe('Kontrak sumber harga KKP', () => {
  it('mempertahankan tanggal sumber dan mengubah angka desimal JSON tanpa memakai tanggal pengambilan', () => {
    const parsed = parseMarketPricePage(page, 1, undefined, now);
    expect(parsed.active_date).toBe('2026-12-14');
    expect(parsed.data[0]?.avg_harga_produsen).toBe(18000.25);
    expect(parsed.data[0]?.jml_ikan).toBe(47);
  });
  it('menolak harga kosong, nol, negatif, tidak finite, dan format lokal ambigu', () => {
    for (const price of ['', null, 0, -1, Infinity, '18.000,25'])
      expect(() =>
        parseMarketPricePage(
          { ...page, data: [{ ...row, avg_harga_produsen: price }] },
          1,
          undefined,
          now,
        ),
      ).toThrow();
  });
  it('menolak halaman parsial, metadata tidak konsisten, dan respons kosong agar cache tidak tertimpa', () => {
    for (const change of [
      { data: [] },
      { total_rows: 2 },
      { page: 2 },
      { total_pages: 2 },
      { total_rows: 0, total_pages: 0, data: [] },
    ])
      expect(() => parseMarketPricePage({ ...page, ...change }, 1, undefined, now)).toThrow();
  });
  it('menolak tanggal masa depan atau campuran tanggal dalam satu snapshot', () => {
    expect(() =>
      parseMarketPricePage(
        { ...page, active_date: '2026-12-24', data: [{ ...row, tgl_bongkar: '2026-12-24' }] },
        1,
        undefined,
        now,
      ),
    ).toThrow();
    expect(() => parseMarketPricePage(page, 1, '2026-12-13', now)).toThrow();
  });
  it('menerima respons rentang yang tidak mengisi active_date jika semua baris cocok dengan tanggal terkunci', () => {
    expect(
      parseMarketPricePage({ ...page, active_date: null }, 1, '2026-12-14', now).active_date,
    ).toBe('2026-12-14');
  });
  it('menghitung usia data berdasarkan pergantian hari Jakarta, bukan selisih jam sinkronisasi', () => {
    const date = new Date('2026-12-14T00:00:00Z');
    expect(marketDateAge(date, new Date('2026-12-14T16:59:59Z'))).toBe(0);
    expect(marketDateAge(date, new Date('2026-12-14T17:00:00Z'))).toBe(1);
    expect(marketDateAge(date, now)).toBe(9);
  });
});

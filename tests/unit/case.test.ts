import { expect, it } from 'bun:test';
import { toSnakeCaseKeys } from '../../src/lib/case';

it('konversi API mempertahankan nilai, tanggal, dan objek sumber', () => {
  const date = new Date('2026-12-11T00:00:00Z');
  const input = {
    coopId: 'CoopAbC',
    photoURL: 'https://storage.example/PhotoKey?X-Amz-Signature=ABC',
    recordedAt: date,
    proposedParams: { batchId: 'BatchABC', dampak_rupiah: -1000 },
    readings: [{ tempC: 6, source: 'ESP32' }],
    status: 'IN_STORAGE',
    qualityScore: null,
  };
  const output = toSnakeCaseKeys(input);
  expect(output).toEqual({
    coop_id: 'CoopAbC',
    photo_url: input.photoURL,
    recorded_at: date,
    proposed_params: { batch_id: 'BatchABC', dampak_rupiah: -1000 },
    readings: [{ temp_c: 6, source: 'ESP32' }],
    status: 'IN_STORAGE',
    quality_score: null,
  });
  expect(JSON.parse(JSON.stringify(output)).recorded_at).toBe('2026-12-11T00:00:00.000Z');
  expect(input.proposedParams).toEqual({ batchId: 'BatchABC', dampak_rupiah: -1000 });
});

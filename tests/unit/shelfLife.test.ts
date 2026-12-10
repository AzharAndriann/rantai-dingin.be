import { describe, expect, it } from 'bun:test';
import { calculateShelfLife } from '../../src/services/shelfLife';
import { roomStatus } from '../../src/services/roomStatus';

const start = new Date('2026-12-01T00:00:00Z');
const hour = 3600000;
const input = {
  receivedAt: start,
  baseShelfLifeHours: 72,
  qualityFactor: 1,
  maxSafeTempC: 4,
  accelerationPerDegC: 0.5,
  readings: [],
};

describe('Estimasi umur simpan demo', () => {
  it('mengurangi usia batch dan penalti suhu per interval', () => {
    const result = calculateShelfLife(
      {
        ...input,
        readings: [
          { recordedAt: start, tempC: 6 },
          { recordedAt: new Date(+start + 2 * hour), tempC: 4 },
        ],
      },
      new Date(+start + 4 * hour),
    );
    expect(result.remainingHours).toBe(66);
    expect(result.penaltyHours).toBe(2);
  });
  it('menggunakan bacaan terakhir sebelum batch masuk tanpa menghitung interval sebelum batch', () => {
    const result = calculateShelfLife(
      { ...input, readings: [{ recordedAt: new Date(+start - hour), tempC: 6 }] },
      new Date(+start + hour),
    );
    expect(result.remainingHours).toBe(70);
  });
  it('mengurutkan data dan mengabaikan bacaan di masa depan', () => {
    const result = calculateShelfLife(
      {
        ...input,
        readings: [
          { recordedAt: new Date(+start + 10 * hour), tempC: 80 },
          { recordedAt: start, tempC: 4 },
        ],
      },
      new Date(+start + hour),
    );
    expect(result.remainingHours).toBe(71);
  });
  it('data yang hilang atau basi menurunkan confidence', () => {
    expect(calculateShelfLife(input, new Date(+start + hour)).confidence).toBe('LOW');
    expect(
      calculateShelfLife(
        { ...input, readings: [{ recordedAt: start, tempC: 1 }] },
        new Date(+start + hour),
      ).confidence,
    ).toBe('LOW');
  });
  it('sisa umur tidak negatif dan faktor mutu ikut dihitung', () => {
    expect(
      calculateShelfLife({ ...input, qualityFactor: 0.5 }, new Date(+start + hour)).remainingHours,
    ).toBe(35);
    expect(calculateShelfLife(input, new Date(+start + 100 * hour)).remainingHours).toBe(0);
  });
});

it('status ruang menggunakan batas GREEN/YELLOW/RED', () => {
  expect(roomStatus(1, 0, 4)).toBe('GREEN');
  expect(roomStatus(3, 0, 4)).toBe('YELLOW');
  expect(roomStatus(4, 0, 4)).toBe('YELLOW');
  expect(roomStatus(6, 0, 4)).toBe('RED');
});

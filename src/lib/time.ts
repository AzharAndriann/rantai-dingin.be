import { ApiError } from './errors';

export const DAY_MS = 24 * 60 * 60 * 1000;

export function validateTimeRange(from: Date, to: Date, maxDays: number) {
  const duration = to.getTime() - from.getTime();
  if (!Number.isFinite(duration) || duration <= 0) {
    throw new ApiError(400, 'Waktu from harus lebih awal daripada to.');
  }
  if (duration > maxDays * DAY_MS) {
    throw new ApiError(400, `Rentang waktu maksimal ${maxDays} hari.`);
  }
}

export function jakartaDate(now = new Date()) {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Jakarta',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now);
}

export function jakartaMidnight(date: string) {
  return new Date(`${date}T00:00:00+07:00`);
}

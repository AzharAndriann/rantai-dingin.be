import type { RoomStatus } from '@prisma/client';

export function roomStatus(tempC: number, idealTempC: number, maxTempC: number): RoomStatus {
  if (tempC > maxTempC) return 'RED';
  if (tempC > idealTempC + (maxTempC - idealTempC) / 2) return 'YELLOW';
  return 'GREEN';
}

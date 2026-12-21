import { z } from 'zod';

export const idParams = z.object({ id: z.string().min(1) });
export const pagination = z.strictObject({
  page: z.coerce.number().int().min(1).max(2147483647).default(1),
  page_size: z.coerce.number().int().min(1).max(100).default(50),
});
export const batchInput = z.object({
  code: z.string().min(1).max(80),
  speciesId: z.string().min(1),
  roomId: z.string().min(1),
  fishermanName: z.string().min(1).max(120),
  weightKg: z.number().positive().max(100000),
  receivedAt: z.iso.datetime().optional(),
  photoKey: z.string().max(500).optional(),
});
// Share validators with agent tools while exposing snake_case to API clients.
export const batchBody = z.strictObject({
  code: batchInput.shape.code,
  species_id: batchInput.shape.speciesId,
  room_id: batchInput.shape.roomId,
  fisherman_name: batchInput.shape.fishermanName,
  weight_kg: batchInput.shape.weightKg,
  received_at: batchInput.shape.receivedAt,
  photo_key: batchInput.shape.photoKey,
});
export const secure = [{ bearerAuth: [] }];

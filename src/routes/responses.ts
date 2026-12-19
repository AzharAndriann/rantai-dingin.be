import { z } from 'zod';

export const profileSchema = z.object({
  id: z.string(),
  name: z.string(),
  email: z.email(),
  role: z.enum(['MANAGER', 'STAFF']),
  coop_id: z.string(),
  created_at: z.iso.datetime(),
  cooperative: z.object({ id: z.string(), name: z.string() }),
});

export const roomSchema = z.object({
  id: z.string(),
  coop_id: z.string(),
  name: z.string(),
  ideal_temp_c: z.number(),
  max_temp_c: z.number(),
  status: z.enum(['GREEN', 'YELLOW', 'RED']),
});

export const speciesSchema = z.object({
  id: z.string(),
  name: z.string(),
  base_shelf_life_hours: z.number(),
  max_safe_temp_c: z.number(),
  acceleration_per_deg_c: z.number(),
  reference_price_per_kg: z.number().int(),
});

export const batchSchema = z.object({
  id: z.string(),
  code: z.string(),
  coop_id: z.string(),
  species_id: z.string(),
  room_id: z.string(),
  fisherman_name: z.string(),
  weight_kg: z.number(),
  received_at: z.iso.datetime(),
  photo_url: z
    .string()
    .nullable()
    .describe('Kunci objek foto; gunakan endpoint /photo untuk URL baca sementara.'),
  quality_score: z.number().int().nullable(),
  quality_reason: z.string().nullable(),
  quality_factor: z.number(),
  remaining_hours: z.number().nullable(),
  confidence: z.enum(['HIGH', 'MEDIUM', 'LOW']),
  priority_rank: z.number().int().nullable(),
  status: z.enum(['IN_STORAGE', 'SOLD', 'DISCARDED']),
  sold_price_per_kg: z.number().int().nullable(),
  updated_at: z.iso.datetime(),
});

export const batchDetailSchema = batchSchema.extend({ species: speciesSchema, room: roomSchema });

export const photoUploadSchema = z.object({
  key: z.string(),
  upload_url: z.url(),
  expires_in: z.number().int(),
});
export const photoReadSchema = z.object({
  photo_key: z.string(),
  photo_url: z.url(),
  expires_in: z.number().int(),
});

export const temperatureReadingSchema = z.object({
  id: z.string(),
  room_id: z.string(),
  temp_c: z.number(),
  source: z.string(),
  recorded_at: z.iso.datetime(),
});

export const roomReadingsSchema = z.object({
  room: roomSchema,
  from: z.iso.datetime(),
  to: z.iso.datetime(),
  readings: z.array(temperatureReadingSchema.extend({ above_limit: z.boolean() })),
  total: z.number().int().nonnegative(),
  take: z.number().int(),
  skip: z.number().int(),
  has_more: z.boolean(),
});

export const buyerSchema = z.object({
  id: z.string(),
  coop_id: z.string(),
  name: z.string(),
  contact: z.string(),
  channel: z.string(),
  interested_species: z.array(z.string()),
  offered_price_per_kg: z.number().int().nullable(),
});

export const offerSchema = z.object({
  id: z.string(),
  batch_id: z.string(),
  buyer_id: z.string(),
  price_per_kg: z.number().int(),
  message: z.string(),
  status: z.enum(['DRAFT', 'SENT', 'ACCEPTED', 'REJECTED']),
  created_at: z.iso.datetime(),
  sent_at: z.iso.datetime().nullable(),
  buyer: buyerSchema,
});

export const approvalDetailSchema = z.object({
  id: z.string(),
  coop_id: z.string(),
  tool_name: z.string(),
  action: z.string(),
  reason: z.string(),
  impact_rp: z.number().int(),
  alternatives: z.array(z.string()).nullable(),
  proposed_params: z.record(z.string(), z.unknown()),
  final_params: z.record(z.string(), z.unknown()).nullable(),
  status: z.enum(['PENDING', 'APPROVED', 'REJECTED', 'EXECUTED', 'FAILED']),
  urgency: z.number().int(),
  batch_id: z.string().nullable(),
  rejection_reason: z.string().nullable(),
  result: z.unknown().nullable(),
  created_at: z.iso.datetime(),
  escalated_at: z.iso.datetime().nullable(),
  decided_at: z.iso.datetime().nullable(),
  decided_by_id: z.string().nullable(),
  executed_at: z.iso.datetime().nullable(),
  decided_by: z
    .object({ id: z.string(), name: z.string(), role: z.enum(['MANAGER', 'STAFF']) })
    .nullable(),
  batch: batchDetailSchema.nullable(),
  offer: offerSchema.nullable(),
});

export const dashboardSchema = z.object({
  generated_at: z.iso.datetime(),
  timezone: z.literal('Asia/Jakarta'),
  summary: z.object({
    active_batches: z.number().int(),
    stock_kg: z.number(),
    pending_approvals: z.number().int(),
    unestimated_batches: z.number().int(),
    room_status_counts: z.object({
      green: z.number().int(),
      yellow: z.number().int(),
      red: z.number().int(),
    }),
  }),
  stock_by_species: z.array(
    z.object({
      species_id: z.string(),
      species_name: z.string(),
      batch_count: z.number().int(),
      weight_kg: z.number(),
    }),
  ),
  rooms: z.array(
    roomSchema.extend({
      latest_reading: temperatureReadingSchema.nullable(),
      reading_stale: z.boolean(),
    }),
  ),
  top_risk_batches: z.array(batchDetailSchema),
  note: z.string(),
});

import { z } from 'zod';
import { metaSchema } from '../lib/pagination';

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
  photo_mime_type: z.string().nullable(),
  photo_size_bytes: z.number().int().nullable(),
  photo_etag: z.string().nullable(),
  quality_score: z.number().int().nullable(),
  quality_reason: z.string().nullable(),
  quality_factor: z.number(),
  remaining_hours: z.number().nullable(),
  confidence: z.enum(['HIGH', 'MEDIUM', 'LOW']),
  priority_rank: z.number().int().nullable(),
  status: z.enum(['IN_STORAGE', 'SOLD', 'DISCARDED']),
  sold_price_per_kg: z.number().int().nullable(),
  sold_at: z.iso.datetime().nullable(),
  discarded_at: z.iso.datetime().nullable(),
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
  expires_in: z.number().int().nullable().describe('null untuk URL publik tanpa kedaluwarsa.'),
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
  data: z.array(temperatureReadingSchema.extend({ above_limit: z.boolean() })),
  meta: metaSchema,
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

export const emailDeliveryStatusSchema = z.enum([
  'QUEUED',
  'SENDING',
  'ACCEPTED',
  'FAILED',
  'REVIEW_REQUIRED',
  'CANCELLED',
]);
export const emailDeliverySchema = z.object({
  id: z.string(),
  coop_id: z.string(),
  offer_id: z.string(),
  approval_id: z.string(),
  recipient: z.string(),
  from_address: z.string(),
  reply_to: z.string(),
  subject: z.string(),
  status: emailDeliveryStatusSchema,
  attempts: z.number().int(),
  uncertain: z.boolean(),
  next_attempt_at: z.iso.datetime(),
  first_attempt_at: z.iso.datetime().nullable(),
  provider_message_id: z.string().nullable(),
  error: z.string().nullable(),
  accepted_at: z.iso.datetime().nullable(),
  created_at: z.iso.datetime(),
  updated_at: z.iso.datetime(),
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
  email_delivery: emailDeliverySchema.nullable().optional(),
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
  execution_lease_until: z.iso.datetime().nullable(),
  recovered_at: z.iso.datetime().nullable(),
  recovery_reason: z.string().nullable(),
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

const reportRoomSchema = z.object({
  id: z.string(),
  name: z.string(),
  status: z.enum(['GREEN', 'YELLOW', 'RED']),
});
const reportTotalsSchema = z.object({
  received_batches: z.number().int(),
  received_kg: z.number(),
  sold_batches: z.number().int(),
  sold_kg: z.number(),
  revenue_rp: z.number(),
  discarded_batches: z.number().int(),
  discarded_kg: z.number(),
  temperature_incidents: z.number().int(),
});

export const periodReportSchema = z.object({
  from: z.iso.date(),
  to: z.iso.date(),
  timezone: z.literal('Asia/Jakarta'),
  totals: reportTotalsSchema,
  daily: z.array(reportTotalsSchema.extend({ date: z.iso.date() })),
  current_inventory: z.object({
    as_of: z.iso.datetime(),
    active_batches: z.number().int(),
    stock_kg: z.number(),
    pending_approvals: z.number().int(),
    rooms: z.array(reportRoomSchema),
  }),
  note: z.string(),
});

export const dailyReportSchema = z.object({
  date: z.iso.date(),
  timezone: z.literal('Asia/Jakarta'),
  active_batches: z.number().int(),
  stock_kg: z.number(),
  sold_kg_today: z.number(),
  revenue_rp_today: z.number(),
  pending_approvals: z.number().int(),
  rooms: z.array(reportRoomSchema),
  received_kg_today: z.number(),
  discarded_kg_today: z.number(),
  temperature_incidents_today: z.number().int(),
  note: z.string(),
});

export const approvalSchema = approvalDetailSchema.omit({
  batch: true,
  offer: true,
  decided_by: true,
});
export const roomWithReadingsSchema = roomSchema.extend({
  readings: z.array(temperatureReadingSchema),
});
export const activitySchema = z.object({
  id: z.string(),
  coop_id: z.string(),
  actor_type: z.enum(['AGENT', 'USER', 'SYSTEM']),
  actor_id: z.string().nullable(),
  action: z.string(),
  tool_name: z.string().nullable(),
  input: z.unknown().nullable(),
  output: z.unknown().nullable(),
  reason: z.string().nullable(),
  batch_id: z.string().nullable(),
  room_id: z.string().nullable(),
  created_at: z.iso.datetime(),
});
export const chatMessageSchema = z.object({
  id: z.string(),
  user_id: z.string(),
  role: z.string(),
  content: z.string(),
  created_at: z.iso.datetime(),
});
export const agentRunSchema = z.object({
  id: z.string(),
  coop_id: z.string(),
  trigger: z.string(),
  status: z.string(),
  steps: z.unknown().nullable(),
  summary: z.string().nullable(),
  error: z.string().nullable(),
  started_at: z.iso.datetime(),
  finished_at: z.iso.datetime().nullable(),
});
export const agentReplySchema = z.object({
  run_id: z.string(),
  status: z.string(),
  summary: z.string(),
});
export const agentJobStatusSchema = z.enum([
  'QUEUED',
  'RUNNING',
  'COMPLETED',
  'FAILED',
  'CANCELLED',
]);
export const agentJobAcceptedSchema = z.object({
  job_id: z.string(),
  status: agentJobStatusSchema,
});
export const agentJobSchema = z.object({
  id: z.string(),
  kind: z.enum(['CHAT', 'SYSTEM']),
  trigger: z.string(),
  status: agentJobStatusSchema,
  requester_id: z.string().nullable(),
  result: agentReplySchema.nullable(),
  error: z.string().nullable(),
  created_at: z.iso.datetime(),
  started_at: z.iso.datetime().nullable(),
  finished_at: z.iso.datetime().nullable(),
  run: z.object({ id: z.string() }).nullable(),
});

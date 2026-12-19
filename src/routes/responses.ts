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

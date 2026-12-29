import { z } from 'zod';
import { listQuery } from '../lib/pagination';
import { DAY_MS, validateTimeRange } from '../lib/time';

export const roomReadingsQuery = listQuery.extend({
  page_size: z.coerce.number().int().min(1).max(10000).default(2000),
  from: z.iso
    .datetime({ offset: true })
    .optional()
    .describe('Awal rentang, inklusif (ISO 8601 dengan zona waktu).'),
  to: z.iso
    .datetime({ offset: true })
    .optional()
    .describe('Akhir rentang, eksklusif (ISO 8601 dengan zona waktu).'),
});

export function roomReadingsRange(
  query: Pick<z.infer<typeof roomReadingsQuery>, 'from' | 'to'>,
  now = new Date(),
) {
  const to = query.to ? new Date(query.to) : now;
  const from = query.from ? new Date(query.from) : new Date(to.getTime() - DAY_MS);
  validateTimeRange(from, to, 31);
  return { from, to };
}

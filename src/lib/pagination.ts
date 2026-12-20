import { z } from 'zod';
import { pagination } from '../routes/schemas';

export const listQuery = pagination.extend({ search: z.string().trim().max(120).optional() });
export const metaSchema = z.object({
  total: z.number().int(),
  take: z.number().int(),
  skip: z.number().int(),
  has_more: z.boolean(),
});
export const pageSchema = <S extends z.ZodType>(item: S) =>
  z.object({ data: z.array(item), meta: metaSchema });
export function page<T>(data: T[], total: number, { take, skip }: { take: number; skip: number }) {
  return { data, meta: { total, take, skip, has_more: skip + data.length < total } };
}

import { z } from 'zod';
import { pagination } from '../routes/schemas';
import type { FastifyReply } from 'fastify';

export const listQuery = pagination.extend({ search: z.string().trim().max(120).optional() });
export const legacyListQuery = listQuery.extend({
  include_meta: z.enum(['true', 'false']).default('false'),
});
export const legacyListSchema = <S extends z.ZodType>(item: S) =>
  z.union([z.array(item), pageSchema(item)]);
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

export function listResult<T>(
  reply: FastifyReply,
  items: T[],
  total: number,
  query: { take: number; skip: number; include_meta: string },
) {
  const result = page(items, total, query);
  reply
    .header('x-total-count', total)
    .header('x-page-size', query.take)
    .header('x-offset', query.skip)
    .header('x-has-more', String(result.meta.has_more));
  return query.include_meta === 'true' ? result : items;
}

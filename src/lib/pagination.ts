import { z } from 'zod';
import { pagination } from '../routes/schemas';
import type { FastifyReply } from 'fastify';
import { ApiError } from './errors';

export const listQuery = pagination.extend({ search: z.string().trim().max(120).optional() });
export const metaSchema = z.object({
  total: z.number().int().nonnegative(),
  total_page: z.number().int().nonnegative(),
  page: z.number().int().positive(),
  page_size: z.number().int().positive(),
});
export const pageSchema = <S extends z.ZodType>(item: S) =>
  z.object({ data: z.array(item), meta: metaSchema });

export interface PageQuery {
  page: number;
  page_size: number;
}

export function prismaPage(query: PageQuery) {
  const skip = (query.page - 1) * query.page_size;
  if (!Number.isSafeInteger(skip) || skip > 2147483647)
    throw new ApiError(400, 'Nomor halaman terlalu besar.');
  return { take: query.page_size, skip };
}

export function page<T>(data: T[], total: number, query: PageQuery) {
  return {
    data,
    meta: {
      total,
      total_page: Math.ceil(total / query.page_size),
      page: query.page,
      page_size: query.page_size,
    },
  };
}

export function listResult<T>(reply: FastifyReply, items: T[], total: number, query: PageQuery) {
  const result = page(items, total, query);
  reply
    .header('x-total-count', total)
    .header('x-total-page', result.meta.total_page)
    .header('x-page', query.page)
    .header('x-page-size', query.page_size);
  return result;
}

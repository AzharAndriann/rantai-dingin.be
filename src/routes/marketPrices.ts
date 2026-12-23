import { z } from 'zod';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { prisma } from '../db';
import { apiResponse } from '../lib/apiResponse';
import { listQuery, page, pageSchema, prismaPage } from '../lib/pagination';
import { secure, idParams } from './schemas';
import { getMarketPriceSync } from '../services/marketPriceSync';
import { MARKET_PRICE_SOURCE } from '../services/marketPriceProvider';
import {
  marketPriceView,
  marketPriceStatus,
  getSpeciesMarketPrices,
} from '../services/marketPrices';

const quoteSchema = z.object({
  id: z.string(),
  source: z.string(),
  source_url: z.url(),
  species_name: z.string(),
  port: z.string(),
  province: z.string(),
  regency: z.string(),
  data_date: z.iso.date(),
  retrieved_at: z.iso.datetime(),
  price_per_kg: z.number().positive(),
  volume_kg: z.number().nonnegative(),
  currency: z.literal('IDR'),
  unit: z.literal('kg'),
  market_level: z.literal('PRODUCER'),
  age_days: z.number().int(),
  is_stale: z.boolean(),
});
const statusSchema = z.object({
  enabled: z.boolean(),
  source: z.string(),
  source_url: z.url(),
  status: z.enum(['IDLE', 'RUNNING', 'SUCCEEDED', 'FAILED']),
  last_attempt_at: z.iso.datetime().nullable(),
  last_success_at: z.iso.datetime().nullable(),
  data_date: z.iso.date().nullable(),
  record_count: z.number().int().nonnegative(),
  error: z.string().nullable(),
  max_age_days: z.number().int(),
  is_stale: z.boolean(),
  schedule: z.string(),
});
const speciesPricesSchema = z.object({
  species: z.object({ id: z.string(), name: z.string() }),
  source: z.string(),
  source_url: z.url(),
  market_level: z.literal('PRODUCER'),
  status: z.enum(['AVAILABLE', 'STALE', 'UNAVAILABLE']),
  quotes: z.array(quoteSchema.extend({ match_type: z.enum(['EXACT_NAME', 'NAME_GROUP']) })),
  total_quotes: z.number().int().nonnegative(),
  warnings: z.array(z.string()),
  reference: z.object({
    source: z.literal('SPECIES_REFERENCE'),
    price_per_kg: z.number(),
    is_market_price: z.literal(false),
  }),
});

export const marketPriceRoutes: FastifyPluginAsyncZod = async (app) => {
  app.get(
    '/',
    {
      preHandler: app.authenticate,
      schema: {
        tags: ['market-prices'],
        summary: 'Harga produsen KKP pada tanggal sumber terakhir, per ikan dan pelabuhan',
        security: secure,
        querystring: listQuery,
        response: { 200: pageSchema(quoteSchema) },
      },
    },
    async (request) => {
      const state = await getMarketPriceSync();
      const { search } = request.query;
      const where = {
        source: MARKET_PRICE_SOURCE,
        dataDate: state?.dataDate ?? new Date(0),
        ...(search
          ? {
              OR: [
                { speciesName: { contains: search, mode: 'insensitive' as const } },
                { port: { contains: search, mode: 'insensitive' as const } },
                { province: { contains: search, mode: 'insensitive' as const } },
                { regency: { contains: search, mode: 'insensitive' as const } },
              ],
            }
          : {}),
      };
      const [rows, count] = await prisma.$transaction([
        prisma.marketPrice.findMany({
          where,
          ...prismaPage(request.query),
          orderBy: [{ speciesName: 'asc' }, { port: 'asc' }, { id: 'asc' }],
        }),
        prisma.marketPrice.count({ where }),
      ]);
      const now = new Date();
      return apiResponse(
        pageSchema(quoteSchema),
        page(
          rows.map((row) => marketPriceView(row, now)),
          count,
          request.query,
        ),
      );
    },
  );
  app.get(
    '/status',
    {
      preHandler: app.authenticate,
      schema: {
        tags: ['market-prices'],
        summary: 'Status sinkronisasi dan tanggal harga sumber terakhir',
        security: secure,
        response: { 200: statusSchema },
      },
    },
    async () => apiResponse(statusSchema, await marketPriceStatus()),
  );
  app.get(
    '/species/:id',
    {
      preHandler: app.authenticate,
      schema: {
        tags: ['market-prices'],
        summary: 'Acuan harga untuk spesies; search mempersempit lokasi',
        security: secure,
        params: idParams,
        querystring: z.strictObject({ search: z.string().trim().max(120).optional() }),
        response: { 200: speciesPricesSchema },
      },
    },
    async (request) =>
      apiResponse(
        speciesPricesSchema,
        await getSpeciesMarketPrices(request.params.id, request.query),
      ),
  );
};

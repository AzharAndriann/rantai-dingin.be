import { z } from 'zod';
import { toSnakeCaseKeys } from './case';

// Normalize dates/JSON and validate the public DTO before Fastify serializes it.
export function apiResponse<S extends z.ZodType>(schema: S, value: unknown): z.output<S> {
  return schema.parse(toSnakeCaseKeys(JSON.parse(JSON.stringify(value))));
}

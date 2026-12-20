import {
  GoogleGenAI,
  type GenerateContentParameters,
  type GenerateContentResponse,
} from '@google/genai';
import { setTimeout as delay } from 'node:timers/promises';
import { env } from '../env';
import { ApiError } from '../lib/errors';

export type GenerateContent = (
  params: GenerateContentParameters,
) => Promise<GenerateContentResponse>;

function retryDelay(error: unknown): number | undefined {
  if (!(error instanceof Error) || error.message.length > 64000) return;
  try {
    const parsed = JSON.parse(error.message);
    const details: unknown = parsed.error?.details ?? parsed.details;
    if (!Array.isArray(details)) return;
    for (const item of details) {
      const match =
        typeof item.retryDelay === 'string' ? /^(\d+(?:\.\d+)?)s$/.exec(item.retryDelay) : null;
      if (match) return Math.ceil(Number(match[1]) * 1000);
    }
  } catch {
    /* Non-JSON provider messages use exponential backoff. */
  }
}

export async function generateWithRetry(
  params: GenerateContentParameters,
  options: { signal?: AbortSignal; generate?: GenerateContent } = {},
) {
  if (!options.generate && !env.GEMINI_API_KEY)
    throw new ApiError(503, 'Layanan AI belum dikonfigurasi.');
  const ai = options.generate
    ? undefined
    : new GoogleGenAI({
        apiKey: env.GEMINI_API_KEY!,
        httpOptions: { timeout: env.AI_REQUEST_TIMEOUT_MS, retryOptions: { attempts: 1 } },
      });
  const generate = options.generate ?? ((input) => ai!.models.generateContent(input));
  const budget = options.signal ?? AbortSignal.timeout(env.AI_RUN_TIMEOUT_MS);
  for (let attempt = 0; ; attempt++) {
    if (budget.aborted) throw new ApiError(504, 'Batas waktu AI tercapai.');
    const signal = AbortSignal.any([budget, AbortSignal.timeout(env.AI_REQUEST_TIMEOUT_MS)]);
    try {
      return await generate({
        ...params,
        config: {
          maxOutputTokens: env.AI_MAX_OUTPUT_TOKENS,
          ...params.config,
          abortSignal: signal,
        },
      });
    } catch (error) {
      if (budget.aborted) throw new ApiError(504, 'Batas waktu AI tercapai.');
      const raw =
        error && typeof error === 'object' ? (error as { status?: unknown; code?: unknown }) : {};
      const status =
        typeof raw.status === 'number'
          ? raw.status
          : typeof raw.code === 'number'
            ? raw.code
            : signal.aborted
              ? 408
              : 0;
      const transient = [408, 429, 500, 502, 503, 504, 529].includes(status);
      if (!transient || attempt >= env.AI_MAX_RETRIES)
        throw new ApiError(
          status === 429 ? 429 : status === 408 ? 504 : 503,
          status === 429
            ? 'Kuota AI sementara tidak tersedia. Coba lagi nanti.'
            : 'Layanan AI tidak tersedia. Coba lagi nanti.',
        );
      const wait =
        retryDelay(error) ?? Math.min(8000, 1000 * 2 ** attempt + Math.floor(Math.random() * 250));
      // Do not retry earlier than provider RetryInfo or wait unboundedly on quota exhaustion.
      if (wait > 30000)
        throw new ApiError(429, 'Kuota AI membutuhkan waktu tunggu lebih lama. Coba lagi nanti.');
      try {
        await delay(wait, undefined, { signal: budget });
      } catch {
        throw new ApiError(504, 'Batas waktu AI tercapai.');
      }
    }
  }
}

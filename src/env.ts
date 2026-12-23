import { z } from 'zod';

const optionalString = z.preprocess(
  (value) => (value === '' ? undefined : value),
  z.string().optional(),
);

export const envSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
    PORT: z.coerce.number().int().min(1).max(65535).default(3000),
    DATABASE_URL: z.url(),
    JWT_SECRET: z.string().min(32),
    DEVICE_API_KEY: z.string().min(16),
    GEMINI_API_KEY: optionalString,
    GEMINI_MODEL: z.string().default('gemini-3.5-flash-lite'),
    MAX_AGENT_STEPS: z.coerce.number().int().min(1).max(20).default(8),
    AGENT_QUEUE_LIMIT: z.coerce.number().int().min(1).max(10000).default(100),
    AGENT_POLL_MS: z.coerce.number().int().min(250).max(10000).default(2000),
    AGENT_HTTP_WAIT_MS: z.coerce.number().int().min(0).max(60000).default(20000),
    AI_MAX_RETRIES: z.coerce.number().int().min(0).max(3).default(2),
    AI_REQUEST_TIMEOUT_MS: z.coerce.number().int().min(1000).max(120000).default(30000),
    AI_RUN_TIMEOUT_MS: z.coerce.number().int().min(1000).max(300000).default(120000),
    AI_MAX_OUTPUT_TOKENS: z.coerce.number().int().min(256).max(8192).default(2048),
    MARKET_PRICE_SYNC_ENABLED: z
      .enum(['true', 'false'])
      .default('true')
      .transform((v) => v === 'true'),
    MARKET_PRICE_MAX_AGE_DAYS: z.coerce.number().int().min(1).max(365).default(3),
    AGENT_ENABLED: z
      .enum(['true', 'false'])
      .default('false')
      .transform((v) => v === 'true'),
    CORS_ORIGIN: z.string().default('http://localhost:3001'),
    APPROVAL_ESCALATE_MINUTES: z.coerce.number().int().min(1).default(30),
    APPROVAL_EXECUTION_TIMEOUT_MS: z.coerce.number().int().min(1000).max(120000).default(30000),
    RESEND_API_KEY: optionalString,
    EMAIL_FROM: optionalString,
    EMAIL_REPLY_TO: optionalString,
    FIREBASE_SERVICE_ACCOUNT_JSON: optionalString,
    S3_ENDPOINT: optionalString,
    S3_REGION: z.string().default('auto'),
    S3_BUCKET: optionalString,
    S3_PUBLIC_BASE_URL: optionalString.pipe(
      z
        .url()
        .refine((value) => {
          const url = new URL(value);
          return (
            ['https:', 'http:'].includes(url.protocol) &&
            !url.username &&
            !url.password &&
            !url.search &&
            !url.hash
          );
        }, 'Gunakan URL HTTP(S) bucket publik tanpa kredensial, query, atau fragment.')
        .optional(),
    ),
    S3_ACCESS_KEY_ID: optionalString,
    S3_SECRET_ACCESS_KEY: optionalString,
  })
  .superRefine((value, ctx) => {
    if (value.AGENT_ENABLED && !value.GEMINI_API_KEY) {
      ctx.addIssue({
        code: 'custom',
        path: ['GEMINI_API_KEY'],
        message: 'Required when AGENT_ENABLED=true',
      });
    }
  });

export const env = envSchema.parse(process.env);

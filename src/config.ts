import { z } from 'zod';

const time = /^([01]\d|2[0-3]):[0-5]\d$/;
const schema = z.object({
  DATABASE_URL: z.string().optional(),
  TMS_BASE_URL: z.url().default('https://d2fx6o52qv8n2b.cloudfront.net'),
  TMS_API_KEY: z.string().optional(),
  TMS_WEBHOOK_SECRET: z.string().min(16).optional(),
  APP_ENCRYPTION_KEY: z.string().transform((s) => Buffer.from(s, 'base64')).refine((b) => b.length === 32, 'must be 32 bytes in base64'),
  CRON_SECRET: z.string().min(16).optional(),
  EVAL_HOOKS_ENABLED: z.string().optional().transform((s) => s === 'true'),
  TMS_TIMEOUT_MS: z.coerce.number().int().positive().default(8_000),
  TMS_DEADLINE_MS: z.coerce.number().int().positive().default(45_000),
  // Same-day booking closes at these IST times: morning, afternoon, evening.
  SAME_DAY_CUTOFFS: z.string().default('09:00,13:00,17:00')
    .transform((s) => s.split(',').map((t) => t.trim()))
    .refine((t) => t.length === 3 && t.every((x) => time.test(x)), 'must be three times like 09:00,13:00,17:00'),
});

export type Config = ReturnType<typeof loadConfig>;

export function loadConfig(env: Record<string, string | undefined> = process.env) {
  // An empty value in .env means "not set".
  const e = schema.parse(Object.fromEntries(Object.entries(env).filter(([, v]) => v !== '')));
  const [morning, afternoon, evening] = e.SAME_DAY_CUTOFFS as [string, string, string];
  return {
    databaseUrl: e.DATABASE_URL,
    encryptionKey: e.APP_ENCRYPTION_KEY,
    cronSecret: e.CRON_SECRET,
    webhookSecret: e.TMS_WEBHOOK_SECRET,
    evalHooksEnabled: e.EVAL_HOOKS_ENABLED,
    cutoffs: { morning, afternoon, evening },
    tms: {
      baseUrl: e.TMS_BASE_URL,
      apiKey: e.TMS_API_KEY,
      timeoutMs: e.TMS_TIMEOUT_MS,
      deadlineMs: e.TMS_DEADLINE_MS,
      retryBaseMs: 300, // first retry waits up to this long, then it doubles
      maxSends: 4, // how often one round may re-send the same write before leaving it to the next tick
    },
    // The TMS allows 30 a minute. We stop at 25, and polling at 15, so live chats always have room.
    rateLimit: { windowMs: 60_000, max: 25, maxPolling: 15 },
    tick: { budgetMs: 200_000, leaseMs: 300_000 },
  };
}

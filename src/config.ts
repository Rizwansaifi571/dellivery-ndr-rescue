import { z } from 'zod';

const time = /^([01]\d|2[0-3]):[0-5]\d$/;
const schema = z.object({
  DATABASE_URL: z.string().optional(),
  TMS_BASE_URL: z.url().default('https://d2fx6o52qv8n2b.cloudfront.net'),
  TMS_API_KEY: z.string().optional(),
  TMS_WEBHOOK_SECRET: z.string().min(16).optional(),
  APP_ENCRYPTION_KEY: z.string().transform((s) => Buffer.from(s, 'base64')).refine((b) => b.length === 32, 'must be 32 bytes in base64'),
  CRON_SECRET: z.string().min(16).optional(),
  REMINDER_DELAY_MINUTES: z.coerce.number().positive().default(30),
  OUTREACH_PER_TICK: z.coerce.number().int().min(0).default(10),
  // All chats the agent may ever open by itself. A small default, so that a new installation never contacts a whole list by accident.
  OUTREACH_TOTAL: z.coerce.number().int().min(0).default(10),
  // Optional second opinion for messages the rules do not understand. Without a key it is off.
  LLM_ORDER: z.string().default('gemini,groq').transform((s) => s.split(',').map((p) => p.trim())).pipe(z.array(z.enum(['gemini', 'groq']))),
  GEMINI_API_KEY: z.string().optional(),
  GEMINI_MODEL: z.string().default('gemini-3.5-flash-lite'),
  GROQ_API_KEY: z.string().optional(),
  GROQ_MODEL: z.string().default('openai/gpt-oss-20b'),
  EVAL_HOOKS_ENABLED: z.string().optional().transform((s) => s === 'true'),
  // Ops console. Without a password only demo access can open it, and only if that is switched on.
  CONSOLE_PASSWORD: z.string().min(12).optional(),
  DEMO_ACCESS: z.string().optional().transform((s) => s === 'true'),
  DEMOS_PER_HOUR: z.coerce.number().int().min(0).default(100),
  // Assumption: about 6 business messages at Rs 0.115 plus GST each.
  MESSAGING_COST_RS: z.coerce.number().min(0).default(0.8),
  USD_INR: z.coerce.number().positive().default(90),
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
    reminderDelayMs: e.REMINDER_DELAY_MINUTES * 60_000,
    outreachPerTick: e.OUTREACH_PER_TICK,
    outreachTotal: e.OUTREACH_TOTAL,
    console: { password: e.CONSOLE_PASSWORD, demoAccess: e.DEMO_ACCESS },
    demosPerHour: e.DEMOS_PER_HOUR,
    costs: { messagingRs: e.MESSAGING_COST_RS, usdInr: e.USD_INR },
    llm: {
      order: e.LLM_ORDER,
      gemini: { key: e.GEMINI_API_KEY, model: e.GEMINI_MODEL },
      groq: { key: e.GROQ_API_KEY, model: e.GROQ_MODEL },
      timeoutMs: 2_500, // each provider gets one try, so a customer waits at most 5 seconds longer
      pauseMs: 10 * 60_000, // after a quota error, unless the provider asks for longer
      downMs: 60_000, // after a timeout or a server error
    },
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

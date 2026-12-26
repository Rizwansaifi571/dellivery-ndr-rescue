/** Fields that are safe to print. Anything else is masked, so forgetting to mask something is not a leak. */
const SAFE_FIELDS = new Set([
  'tenantId', 'awb', 'conversationId', 'writeSeq', 'action', 'status', 'code', 'route', 'method', 'httpStatus', 'ms',
  'attempt', 'attempts', 'waitMs', 'priority', 'page', 'count', 'settled', 'reminders', 'sweepFinished', 'reason', 'errorName',
  'provider', 'model', 'ok', 'started',
]);

export type LogFields = Record<string, unknown>;
export interface Logger {
  info(message: string, fields?: LogFields): void;
  warn(message: string, fields?: LogFields): void;
  error(message: string, fields?: LogFields): void;
}

/** Second line of defence: hides keys, phone numbers and email addresses inside text. */
export function maskText(text: string): string {
  return text
    .replace(/Bearer\s+\S+/gi, 'Bearer [masked]')
    .replace(/\b[a-z]{2,8}_[A-Za-z0-9]{16,}\b/g, '[masked key]')
    .replace(/\S+@\S+\.\S+/g, '[masked email]')
    .replace(/(?:\+?91[\s-]?)?\b[6-9]\d{4}[\s-]?\d{5}\b/g, '[masked phone]');
}

export function maskFields(fields: LogFields): LogFields {
  return Object.fromEntries(
    Object.entries(fields).map(([key, value]) => {
      if (!SAFE_FIELDS.has(key)) return [key, '[masked]'];
      if (typeof value === 'string') return [key, maskText(value)];
      return [key, value === null || typeof value !== 'object' ? value : '[masked]'];
    }),
  );
}

export function createLogger(write: (line: string) => void = (line) => console.log(line)): Logger {
  const log = (level: string) => (message: string, fields: LogFields = {}) =>
    write(JSON.stringify({ level, at: new Date().toISOString(), message: maskText(message), ...maskFields(fields) }));
  return { info: log('info'), warn: log('warn'), error: log('error') };
}

/** Errors can quote customer data, so we log only their type and code. */
export function errorFields(error: unknown): LogFields {
  const e = error as { name?: string; code?: string };
  return { errorName: e?.name ?? 'Unknown', code: e?.code };
}

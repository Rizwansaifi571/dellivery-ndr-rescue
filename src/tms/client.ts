import { z } from 'zod';
import type { Context } from '../context';
import { backoffMs, sleep } from '../util';
import { TmsApiError, TmsDeadlineError, TmsNoAnswerError, TmsUnreadableError, isRejection } from './errors';
import { blockTenant, reserveRequest } from './rate-limiter';
import {
  type CallOptions, type Ndr, type NdrPage, type Pincode, type Shipment,
  ndrListSchema, ndrSchema, pincodeSchema, shipmentSchema,
} from './types';

export interface TmsTenant {
  id: number;
  apiKey: string;
}

export type WriteEndpoint = 'reattempt' | 'address' | 'payment-mode' | 'rto' | 'opt-out';

interface Request<T> extends CallOptions {
  method: 'GET' | 'POST';
  path: string;
  route: string; // the path without values, because a pincode in a log is personal data
  schema: z.ZodType<T>;
  body?: string;
  idempotencyKey?: string;
}

export type TmsClient = ReturnType<typeof createTmsClient>;

export function createTmsClient(ctx: Context, tenant: TmsTenant) {
  const { baseUrl, timeoutMs, deadlineMs, retryBaseMs } = ctx.config.tms;
  const defaultDeadline = () => Date.now() + deadlineMs;

  /** One request, sent once. Only a 429 is repeated here: the TMS refused it, so nothing can have happened. */
  async function send<T>(req: Request<T>): Promise<T> {
    const deadline = req.deadline ?? defaultDeadline();
    for (;;) {
      if (Date.now() >= deadline) throw new TmsDeadlineError('no time left to call the TMS');
      const waitMs = await reserveRequest(ctx, tenant.id, req.priority ?? 'live');
      if (waitMs > 0) {
        if (Date.now() + waitMs >= deadline) throw new TmsDeadlineError('no time left to call the TMS');
        await sleep(waitMs);
        continue; // someone else may have taken the place, so ask again
      }
      // Checked again right before sending: a paused serverless instance may wake up long after its lease ran out.
      const remaining = deadline - Date.now();
      if (remaining <= 0) throw new TmsDeadlineError('no time left to call the TMS');

      const started = Date.now();
      let response: Response;
      let text: string;
      try {
        response = await ctx.fetch(baseUrl + req.path, {
          method: req.method,
          headers: {
            Authorization: `Bearer ${tenant.apiKey}`,
            ...(req.body === undefined ? {} : { 'Content-Type': 'application/json' }),
            ...(req.idempotencyKey ? { 'Idempotency-Key': req.idempotencyKey } : {}),
          },
          body: req.body,
          cache: 'no-store', // Next.js must never answer a TMS read from its cache
          signal: AbortSignal.timeout(Math.min(timeoutMs, remaining)),
        });
        text = await response.text();
      } catch (error) {
        ctx.log.warn('tms no answer', { tenantId: tenant.id, route: req.route, ms: Date.now() - started, errorName: (error as Error).name });
        throw new TmsNoAnswerError('the TMS did not answer');
      }
      ctx.log.info('tms request', { tenantId: tenant.id, method: req.method, route: req.route, httpStatus: response.status, ms: Date.now() - started });

      if (response.status === 429) {
        const seconds = Number(response.headers.get('retry-after'));
        await blockTenant(ctx, tenant.id, seconds > 0 ? seconds * 1000 : 5_000);
        continue;
      }
      const json = parseJson(text);
      if (!response.ok) {
        const error = (json as any)?.error;
        throw new TmsApiError(response.status, error?.code ?? 'UNKNOWN', error?.message ?? 'TMS error');
      }
      const parsed = req.schema.safeParse(json);
      if (!parsed.success) {
        ctx.log.error('tms answer not readable', { tenantId: tenant.id, route: req.route, reason: badFields(parsed.error) });
        throw new TmsUnreadableError('the TMS answer was not readable');
      }
      return parsed.data;
    }
  }

  /** Reads are harmless to repeat, so retry everything except a clear "no" and an answer we would never understand. */
  async function read<T>(req: Omit<Request<T>, 'method'>): Promise<T> {
    const deadline = req.deadline ?? defaultDeadline();
    for (let attempt = 0; ; attempt++) {
      try {
        return await send({ ...req, method: 'GET', deadline });
      } catch (error) {
        if (error instanceof TmsDeadlineError || error instanceof TmsUnreadableError || isRejection(error)) throw error;
        const waitMs = backoffMs(attempt, retryBaseMs);
        if (Date.now() + waitMs >= deadline) throw error;
        await sleep(waitMs);
      }
    }
  }

  async function getNdrPage(page: number, options: CallOptions = {}): Promise<NdrPage> {
    const list = await read({ ...options, path: `/v1/ndr?status=open&per_page=50&page=${page}`, route: '/v1/ndr', schema: ndrListSchema });
    // List rows come without a status (only ?awb= lookups have one). We asked for open ones, so they are open.
    return { ...list, data: readableNdrs(list.data.map((row) => ({ status: 'open', ...(row as object) }))) };
  }

  function readableNdrs(rows: unknown[]): Ndr[] {
    return rows.flatMap((row) => {
      const parsed = ndrSchema.safeParse(row);
      if (parsed.success) return [parsed.data];
      ctx.log.error('ndr skipped, not readable', { tenantId: tenant.id, reason: badFields(parsed.error) });
      return [];
    });
  }

  return {
    /** Yields every page of open NDRs, following next_page. */
    async *ndrPages(startPage = 1, options: CallOptions = {}): AsyncGenerator<NdrPage> {
      for (let page: number | null = startPage; page !== null; ) {
        const result: NdrPage = await getNdrPage(page, options);
        yield result;
        page = result.next_page;
      }
    },

    /** The latest NDR of a shipment, open or closed, or null. */
    async findNdr(awb: string, options: CallOptions = {}): Promise<Ndr | null> {
      const list = await read({ ...options, path: `/v1/ndr?awb=${encodeURIComponent(awb)}`, route: '/v1/ndr?awb', schema: ndrListSchema });
      const matches = readableNdrs(list.data).filter((n) => n.awb === awb);
      return matches.sort((a, b) => Date.parse(b.attempted_at) - Date.parse(a.attempted_at))[0] ?? null;
    },

    getShipment: (awb: string, options: CallOptions = {}): Promise<Shipment> =>
      read({ ...options, path: `/v1/shipments/${encodeURIComponent(awb)}`, route: '/v1/shipments/{awb}', schema: shipmentSchema }),

    getPincode: (pincode: string, options: CallOptions = {}): Promise<Pincode> =>
      read({ ...options, path: `/v1/pincodes/${encodeURIComponent(pincode)}`, route: '/v1/pincodes/{pincode}', schema: pincodeSchema }),

    /**
     * Sends one write exactly once. It never retries, because only the write-back service knows whether that is safe.
     * App code must not call this directly: use performDecision().
     */
    sendWrite: (awb: string, endpoint: WriteEndpoint, body: string, idempotencyKey: string, options: CallOptions = {}): Promise<Shipment> =>
      send({
        ...options, method: 'POST', body, idempotencyKey, schema: shipmentSchema,
        path: `/v1/shipments/${encodeURIComponent(awb)}/${endpoint}`, route: `/v1/shipments/{awb}/${endpoint}`,
      }),

    registerWebhook: (url: string) =>
      send({ method: 'POST', path: '/v1/webhooks', route: '/v1/webhooks', body: JSON.stringify({ url }), schema: z.looseObject({}) }),

    /** Sandbox only: creates a fresh NDR for tests. */
    createSandboxNdr: (input: { reason_code: string; language: string | null; customer_name: string }, options: CallOptions = {}): Promise<{ awb: string }> =>
      send({ ...options, method: 'POST', path: '/v1/sandbox/ndr', route: '/v1/sandbox/ndr', body: JSON.stringify(input), schema: ndrSchema.pick({ awb: true }) }),
  };
}

/** Names of the fields that were wrong, never their values. */
const badFields = (error: z.ZodError) => error.issues.slice(0, 5).map((issue) => issue.path.join('.')).join(', ');

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

import { z } from 'zod';
import { LANGUAGES } from './agent/language';
import { type Source, startConversation, withLease } from './agent/service';
import { mayRing } from './call';
import { type ChatView, afterId, getChat } from './chat-api';
import { refreshFromTms } from './console/actions';
import { REASONS, slotText } from './console/labels';
import { type TimelineEntry, shipmentTimeline } from './console/timeline';
import type { Context } from './context';
import { isId, problem, readJson } from './http';
import { pretendTimeIsUp } from './jobs/reminders';
import { allow, minutesUntilNextWindow, visitorOf } from './limits';
import { errorFields } from './logger';
import { lookupNdr } from './ndr/import';
import { secretMatches } from './security/crypto';
import { tenantForKey } from './tenants';
import { createTmsClient } from './tms/client';
import { backoffMs, sleep } from './util';

/** "Try it as a customer", and the endpoint that the seed script uses. Both create fresh sandbox shipments on our own account. */

const DEMOS_PER_VISITOR = 25; // an hour, so that one visitor cannot use up the demos of everybody else
const HOUR = 3600;

const reason = z.enum(Object.keys(REASONS) as [string, ...string[]]);
const demoSchema = z.object({ reason, language: z.enum(LANGUAGES) });
const simulationSchema = demoSchema.extend({ ref: z.string().regex(/^[a-z0-9-]{3,60}$/), name: z.string().trim().min(1).max(60) });

export async function startDemo(ctx: Context, request: Request): Promise<Response> {
  const body = demoSchema.safeParse(await readJson(request));
  if (!body.success) return problem(400, 'reason_and_language_needed');
  if (!ctx.config.tms.apiKey) return problem(503, 'demo_not_set_up');
  const limitReached = (error: string) => problem(429, error, { retry_in_minutes: minutesUntilNextWindow(ctx.now(), HOUR) });
  if (!(await allow(ctx.db, `demo:${visitorOf(ctx, request)}`, DEMOS_PER_VISITOR, HOUR))) return limitReached('too_many_demos_by_you');
  if (!(await allow(ctx.db, 'demo', ctx.config.demosPerHour, HOUR))) return limitReached('too_many_demos');
  const id = await createChat(ctx, { ...body.data, name: 'Demo Customer' }, { source: 'demo' });
  return Response.json({ conversation_id: id });
}

/** Protected by CRON_SECRET. The same `ref` always returns the same conversation, so the script can be run again. */
export async function startSimulation(ctx: Context, request: Request): Promise<Response> {
  if (!secretMatches(request.headers.get('authorization')?.replace(/^Bearer /, ''), ctx.config.cronSecret)) return problem(401, 'unauthorized');
  const body = simulationSchema.safeParse(await readJson(request));
  if (!body.success) return problem(400, 'bad_input');
  if (!ctx.config.tms.apiKey) return problem(503, 'demo_not_set_up');
  const { ref, ...wish } = body.data;
  return withLease(ctx, `simulate:${ref}`, Date.now() + 60_000, async () => {
    const [old] = await ctx.db.query('select id from conversations where source_ref = $1', [ref]);
    return Response.json({ conversation_id: old?.id ?? (await createChat(ctx, wish, { source: 'simulated', ref })), existed: Boolean(old) });
  });
}

async function createChat(ctx: Context, wish: { reason: string; language: string; name: string }, from: { source: Source; ref?: string }): Promise<string> {
  const tenant = await tenantForKey(ctx, ctx.config.tms.apiKey!, { name: 'pilot', poll: true });
  const client = createTmsClient(ctx, tenant);
  const deadline = Date.now() + 80_000; // longer than the one-minute window of the rate limiter, so a full minute is waited out
  let awb: string | undefined;
  for (let attempt = 0; !awb; attempt++) {
    try {
      ({ awb } = await client.createSandboxNdr({ reason_code: wish.reason, language: wish.language, customer_name: wish.name }, { deadline }));
    } catch (error) {
      // The sandbox fails now and then. An extra test shipment does no harm, so just try again.
      if (attempt === 3 || Date.now() >= deadline) throw error;
      await sleep(backoffMs(attempt, ctx.config.tms.retryBaseMs));
    }
  }
  const ndr = await lookupNdr(ctx, tenant, awb, { deadline });
  if (!ndr) throw new Error('the new sandbox shipment was not found');
  // The sandbox does not know "hinglish", so our own choice wins.
  const { conversationId } = await startConversation(ctx, tenant, { ...ndr, customer: { ...ndr.customer, preferred_language: wish.language } }, from);
  await refreshFromTms(ctx, { tenant_id: tenant.id, awb }).catch((error) => ctx.log.warn('first shipment read failed', { awb, ...errorFields(error) }));
  return conversationId;
}

export interface DemoView extends ChatView {
  awb: string;
  shipment: { status: string; paymentMode: string; nextAttempt: string | null; optedOut: boolean; readAt: string } | null;
  timeline: TimelineEntry[];
  /** Which wait can be skipped now. */
  canSkip: 'reminder' | 'handover' | null;
  withPerson: boolean;
  /** The reminder was not answered, so the browser call can start. */
  canCall: boolean;
}

/** The chat plus the live panel beside it. Works only for demo chats, whose data is invented. */
export async function readDemo(ctx: Context, request: Request, id: string): Promise<Response> {
  const demo = await findDemo(ctx, id);
  if (!demo) return problem(404, 'unknown_demo');
  const [chat, timeline, canCall] = await Promise.all([getChat(ctx, id, afterId(request)), shipmentTimeline(ctx.db, demo.tenant_id, demo.awb, ctx.config.costs.usdInr), mayRing(ctx.db, id)]);
  const s = demo.shipment;
  const view: DemoView = {
    ...chat!, awb: demo.awb, timeline,
    shipment: s && { status: s.status, paymentMode: s.payment_mode, nextAttempt: s.next_attempt ? slotText(s.next_attempt) : null, optedOut: s.opted_out, readAt: new Date(s.read_at).toISOString() },
    canSkip: demo.reminder_due_at ? (demo.reminder_sent_at ? 'handover' : 'reminder') : null,
    withPerson: demo.human_takeover,
    canCall,
  };
  return Response.json(view);
}

const stepSchema = z.object({ step: z.enum(['reminder', 'handover', 'refresh']) });

export async function stepDemo(ctx: Context, request: Request, id: string): Promise<Response> {
  const demo = await findDemo(ctx, id);
  if (!demo) return problem(404, 'unknown_demo');
  const body = stepSchema.safeParse(await readJson(request));
  if (!body.success) return problem(400, 'bad_step');
  if (body.data.step === 'refresh') {
    // Each read counts towards the 30 requests a minute that all demos share.
    if (!(await allow(ctx.db, `refresh:${id}`, 6, 60))) return problem(429, 'too_many_refreshes');
    await refreshFromTms(ctx, demo);
  } else {
    await pretendTimeIsUp(ctx, id, body.data.step);
  }
  return Response.json({ ok: true });
}

async function findDemo(ctx: Context, id: string) {
  if (!isId(id)) return null;
  const [row] = await ctx.db.query<any>(
    `select c.tenant_id, c.awb, c.reminder_due_at, c.reminder_sent_at, c.human_takeover, to_jsonb(s) as shipment
     from conversations c left join shipments s on s.tenant_id = c.tenant_id and s.awb = c.awb
     where c.id = $1 and c.source in ('demo', 'simulated')`,
    [id],
  );
  return row ?? null;
}

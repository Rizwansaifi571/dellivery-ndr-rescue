import { z } from 'zod';
import { cityForPincode } from '../agent/address';
import { type Env, afterWrite } from '../agent/decide';
import { type Conversation, conversationLease, loadConversation, pincodeProblem, renderFor, withLease } from '../agent/service';
import type { AgentState } from '../agent/state';
import type { Context } from '../context';
import type { Queryable } from '../db/db';
import { addEvent, saveShipment } from '../events';
import { allow } from '../limits';
import { errorFields } from '../logger';
import { isOptedOut } from '../opt-outs';
import { type DeliverySlot, checkSlot, istNow } from '../rules/dates';
import { getTenant } from '../tenants';
import { createTmsClient } from '../tms/client';
import { SLOTS } from '../tms/types';
import type { Decision } from '../writeback/decision';
import { performDecision } from '../writeback/service';
import { type Session, mayChange } from './session';

/**
 * What a person can do in a conversation. Everything runs under the same lease as the agent's answers, so the agent and
 * a person never act at the same time.
 */
const text = (max: number) => z.string().trim().min(1).max(max);
export const actionSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('take_over') }),
  z.object({ type: z.literal('hand_back') }),
  z.object({ type: z.literal('handled') }),
  z.object({ type: z.literal('refresh') }),
  z.object({ type: z.literal('reply'), client_id: z.uuid(), text: text(1_000) }),
  z.object({
    type: z.literal('decide'),
    decision: z.discriminatedUnion('action', [
      z.object({ action: z.literal('reattempt'), date: text(10), slot: z.enum(SLOTS) }),
      z.object({ action: z.literal('address'), line1: text(200), landmark: z.string().trim().max(100).transform((s) => s || null), pincode: text(10) }),
      z.object({ action: z.literal('prepaid') }),
      z.object({ action: z.literal('rto') }),
    ]),
  }),
]);
export type ConsoleAction = z.infer<typeof actionSchema>;

/** `ok: true` also covers "saved, the TMS has not answered yet". */
export type ActionResult = { ok: true; note?: 'saved' } | { ok: false; error: string; suggestion?: DeliverySlot | null };
const refuse = (error: string, more: { suggestion?: DeliverySlot | null } = {}): ActionResult => ({ ok: false, error, ...more });

export async function performAction(ctx: Context, session: Session, id: string, action: ConsoleAction): Promise<ActionResult | null> {
  const first = await loadConversation(ctx.db, id);
  if (!first) return null;
  if (!mayChange(session, first.source)) return refuse('demo_may_not_change');
  if (action.type === 'refresh') {
    // Each read counts towards the 30 requests a minute that everybody shares.
    if (!(await allow(ctx.db, `refresh:${id}`, 6, 60))) return refuse('too_many_refreshes');
    return refreshFromTms(ctx, first);
  }

  const deadline = Date.now() + 20_000 + (action.type === 'decide' ? ctx.config.tms.deadlineMs : 0);
  const result = await withLease(ctx, conversationLease(id), deadline, async () => {
    const chat = (await loadConversation(ctx.db, id))!; // read again: the agent may just have answered
    switch (action.type) {
      case 'take_over': return setTakeover(ctx, chat, true, session.name);
      case 'hand_back': return setTakeover(ctx, chat, false, session.name);
      case 'handled': return markHandled(ctx, chat, session.name);
      case 'reply': return (await whyNotNow(ctx, chat)) ?? reply(ctx, chat, action.text, action.client_id, session.name);
      case 'decide': return (await whyNotNow(ctx, chat)) ?? decide(ctx, chat, action.decision, session.name);
    }
  });
  if (action.type === 'decide' && result?.ok) {
    // The answer to a write has no timeline, so read the shipment once. The decision stands even if this fails.
    await refreshFromTms(ctx, first).catch((error) => ctx.log.warn('shipment read after a decision failed', { awb: first.awb, ...errorFields(error) }));
  }
  return result;
}

/** Writing to a customer or for a customer needs an active takeover, and never happens after an opt-out. */
async function whyNotNow(ctx: Context, chat: Conversation): Promise<ActionResult | null> {
  if (await isOptedOut(ctx.db, chat.tenant_id, chat.awb)) return refuse('opted_out');
  if (chat.closed_at) return refuse('closed');
  return chat.human_takeover ? null : refuse('not_taken_over');
}

const about = (chat: Conversation) => ({ tenantId: chat.tenant_id, awb: chat.awb, conversationId: chat.id });

async function setTakeover(ctx: Context, chat: Conversation, on: boolean, by: string): Promise<ActionResult> {
  if (chat.human_takeover === on) return { ok: true };
  if (on && chat.closed_at) return refuse('closed');
  // The question that was open before a person joined must never be confirmed by a "yes" meant for that person.
  const state: Partial<AgentState> = on ? { pending: null, asked: null } : { confused: 0, wrongPerson: false, closedPolitely: false, received: false };
  await ctx.db.tx(async (q) => {
    await q.query(
      `update conversations set human_takeover = $2, needs_human = $2, reminder_due_at = null, agent_state = agent_state || $3::jsonb, updated_at = $4 where id = $1`,
      [chat.id, on, JSON.stringify(state), ctx.now()],
    );
    await addEvent(q, { ...about(chat), type: on ? 'human_took_over' : 'human_handed_back', detail: { by } });
  });
  return { ok: true };
}

async function markHandled(ctx: Context, chat: Conversation, by: string): Promise<ActionResult> {
  if (!chat.needs_human) return { ok: true };
  await ctx.db.tx(async (q) => {
    await q.query('update conversations set needs_human = false, updated_at = $2 where id = $1', [chat.id, ctx.now()]);
    await addEvent(q, { ...about(chat), type: 'human_handled', detail: { by } });
  });
  return { ok: true };
}

async function reply(ctx: Context, chat: Conversation, body: string, clientId: string, by: string): Promise<ActionResult> {
  await ctx.db.tx(async (q) => {
    if (await say(q, ctx, chat, body, clientId)) await addEvent(q, { ...about(chat), type: 'human_reply', detail: { by } });
  });
  return { ok: true };
}

/** Adds a message from the desk. Returns false if this client id was already sent. */
async function say(q: Queryable, ctx: Context, chat: Conversation, body: string, clientId: string | null): Promise<boolean> {
  const added = await q.query(
    `insert into messages (conversation_id, sender, body, client_id) values ($1, 'human', $2, $3)
     on conflict (conversation_id, client_id) where client_id is not null do nothing returning id`,
    [chat.id, body, clientId],
  );
  await q.query('update conversations set updated_at = $2 where id = $1', [chat.id, ctx.now()]);
  return added.length > 0;
}

type DeskDecision = Extract<ConsoleAction, { type: 'decide' }>['decision'];

/** The same checks and the same way into the TMS as for the agent. Then the customer is told, in their language. */
async function decide(ctx: Context, chat: Conversation, wish: DeskDecision, by: string): Promise<ActionResult> {
  const tenant = await getTenant(ctx, chat.tenant_id);
  const env: Env = { now: ctx.now(), cutoffs: ctx.config.cutoffs, reason: chat.reason_code };
  let decision: Decision;
  if (wish.action === 'reattempt') {
    const check = checkSlot(wish, env.now, env.cutoffs);
    if (!check.ok) return refuse(check.problem, { suggestion: check.suggestion });
    decision = { ...wish, ...(chat.agent_state.note ? { note: chat.agent_state.note } : {}) };
  } else if (wish.action === 'address') {
    const problem = await pincodeProblem(ctx, tenant, wish.pincode);
    if (problem) return refuse(problem);
    decision = { ...wish, city: cityForPincode(wish.pincode) };
  } else {
    decision = wish.action === 'rto' ? { action: 'rto', reason: 'Confirmed by the NDR desk' } : wish;
  }

  const result = await performDecision(ctx, tenant, { awb: chat.awb, conversationId: chat.id, decision, by });
  if (result.status === 'blocked') return refuse('opted_out');
  if (result.status === 'rejected') return refuse(result.code);

  // The agent must know what was done, in case it gets the chat back. It asks nothing, because a person is here.
  const { state, replies } = afterWrite(decision, result, chat.agent_state, env);
  await ctx.db.tx(async (q) => {
    await q.query(
      `update conversations set agent_state = $2::jsonb, outcome = coalesce($3, outcome), state = case when $3::text is null then state else 'resolved' end where id = $1`,
      [chat.id, JSON.stringify({ ...state, pending: null, asked: null }), result.status === 'confirmed' ? decision.action : null],
    );
    await say(q, ctx, chat, renderFor(chat, replies[0]!, chat.language, istNow(env.now).date), null);
  });
  return result.status === 'unknown' ? { ok: true, note: 'saved' } : { ok: true };
}

export async function refreshFromTms(ctx: Context, chat: Pick<Conversation, 'tenant_id' | 'awb'>): Promise<ActionResult> {
  const shipment = await createTmsClient(ctx, await getTenant(ctx, chat.tenant_id)).getShipment(chat.awb, { deadline: Date.now() + 20_000 });
  await saveShipment(ctx.db, chat.tenant_id, shipment);
  return { ok: true };
}

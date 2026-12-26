import { randomUUID } from 'node:crypto';
import { type BrandSettings, replyLanguage, settingsFor } from '../brands';
import type { Context } from '../context';
import { acquireLease, releaseLease } from '../db/lease';
import type { Queryable } from '../db/db';
import { addEvent } from '../events';
import { errorFields } from '../logger';
import { isOptedOut, recordOptOut } from '../opt-outs';
import { istNow } from '../rules/dates';
import { checkPincode } from '../rules/pincode';
import { getTenant } from '../tenants';
import { type TmsTenant, createTmsClient } from '../tms/client';
import type { Ndr } from '../tms/types';
import { sleep } from '../util';
import type { Decision } from '../writeback/decision';
import { type WriteResult, performDecision, settleShipment } from '../writeback/service';
import type { AddressField } from './address';
import { type Env, type Turn, afterWrite, decide } from './decide';
import type { Language } from './language';
import { readWithLlm } from './llm/fallback';
import { itemName, openingText } from './opening';
import type { AgentState } from './state';
import { type Reply, render } from './templates';
import { understand } from './understand';

/**
 * One customer message, step by step: load the state, understand, decide, write to the TMS, save, answer.
 * All rules are in understand() and decide(). This file only connects them to the database and the TMS.
 */

/** Everything for one message must fit in here, so that the function limit of 120 seconds is never reached. */
const MESSAGE_BUDGET_MS = 90_000;

export interface AgentReply {
  text: string;
}

/** Kept with every conversation, so that demo and simulated chats are never counted as real ones. */
export const SOURCES = ['pilot', 'demo', 'test_hook', 'simulated'] as const;
export type Source = (typeof SOURCES)[number];

export interface Conversation {
  id: string;
  source: Source;
  tenant_id: number;
  awb: string;
  ndr_id: string;
  language: Language;
  needs_human: boolean;
  human_takeover: boolean;
  closed_at: Date | null;
  agent_state: AgentState;
  brand: string;
  reason_code: string;
  items: Ndr['items'];
  customer: Ndr['customer'];
  address: Ndr['address'];
  settings: BrandSettings;
}

/**
 * Starts the conversation for one NDR and returns the opening. If the customer has not answered an earlier opening, the
 * same conversation is returned. If they opted out, no message is sent.
 */
export async function startConversation(
  ctx: Context, tenant: TmsTenant, ndr: Ndr, from: { source: Source; ref?: string } = { source: 'test_hook' },
): Promise<{ conversationId: string; messages: AgentReply[] }> {
  return withLease(ctx, `start:${tenant.id}:${ndr.awb}`, Date.now() + 20_000, async () => {
    const optedOut = await isOptedOut(ctx.db, tenant.id, ndr.awb);
    const [old] = await ctx.db.query(
      `select id, exists (select 1 from messages m where m.conversation_id = c.id and m.sender = 'customer') as answered
       from conversations c where tenant_id = $1 and awb = $2 and closed_at is null`,
      [tenant.id, ndr.awb],
    );
    if (old && (optedOut || !old.answered)) {
      const sent = optedOut ? [] : await ctx.db.query(`select body from messages where conversation_id = $1 and kind = 'opening'`, [old.id]);
      return { conversationId: old.id, messages: sent.map((m) => ({ text: m.body })) };
    }

    const id = randomUUID();
    const opening = openingText(ndr, await settingsFor(ctx.db, ndr.brand, from.source));
    const now = ctx.now();
    await ctx.db.tx(async (q) => {
      if (old) await q.query('update conversations set closed_at = $2, updated_at = $2 where id = $1', [old.id, now]);
      await q.query(
        `insert into conversations (id, tenant_id, awb, ndr_id, language, agent_state, reminder_due_at, source, source_ref)
         values ($1, $2, $3, $4, $5, $6::jsonb, $7, $8, $9)`,
        [id, tenant.id, ndr.awb, ndr.ndr_id, opening.language, JSON.stringify(opening.state), optedOut ? null : new Date(now.getTime() + ctx.config.reminderDelayMs), from.source, from.ref ?? null],
      );
      if (!optedOut) await q.query(`insert into messages (conversation_id, sender, kind, body) values ($1, 'agent', 'opening', $2)`, [id, opening.text]);
      await addEvent(q, { tenantId: tenant.id, awb: ndr.awb, conversationId: id, type: optedOut ? 'contact_blocked' : 'conversation_started', detail: { language: opening.language } });
    });
    return { conversationId: id, messages: optedOut ? [] : [{ text: opening.text }] };
  });
}

/**
 * Handles one customer message and returns the replies after all work is finished. Null if there is no such conversation.
 * With a `clientId` a repeated message is not handled again. If the first try died half-way, the repeat finishes it.
 */
export async function receiveMessage(ctx: Context, conversationId: string, text: string, clientId: string | null = null): Promise<AgentReply[] | null> {
  if (!(await loadConversation(ctx.db, conversationId))) return null;
  const deadline = Date.now() + MESSAGE_BUDGET_MS;

  // One message at a time: two quick messages must not both act on the same state.
  return withLease(ctx, conversationLease(conversationId), deadline, async () => {
    const chat = (await loadConversation(ctx.db, conversationId))!;
    const about = { tenantId: chat.tenant_id, awb: chat.awb, conversationId };
    const messageId = await ctx.db.tx(async (q) => {
      const [added] = await q.query(
        `insert into messages (conversation_id, sender, body, client_id) values ($1, 'customer', $2, $3)
         on conflict (conversation_id, client_id) where client_id is not null do nothing returning id`,
        [conversationId, text, clientId],
      );
      if (!added) return (await q.query('select id from messages where conversation_id = $1 and client_id = $2 and not handled', [conversationId, clientId]))[0]?.id;
      // An answer ends the reminder for good.
      await q.query(`update conversations set reminder_due_at = null, state = 'talking', updated_at = $2 where id = $1`, [conversationId, ctx.now()]);
      await addEvent(q, { ...about, type: 'customer_message' });
      return added.id;
    });
    if (!messageId) return []; // a repeat of a message that is already answered

    if (await isOptedOut(ctx.db, chat.tenant_id, chat.awb)) {
      await flagForHuman(ctx.db, about, 'message_after_opt_out');
      await markHandled(ctx.db, messageId);
      return [];
    }
    // STOP always counts, also while a person has the chat or after a newer chat has replaced this one.
    const isStop = understand(text, { asked: null, language: chat.language }, istNow(ctx.now()).date).intents.includes('opt_out');
    if ((chat.human_takeover || chat.closed_at) && !isStop) {
      if (chat.human_takeover) await flagForHuman(ctx.db, about, 'message_for_person');
      await markHandled(ctx.db, messageId);
      return [];
    }

    const turn = await answer(ctx, chat, text, deadline);
    return saveTurn(ctx, chat, turn, messageId);
  });
}

interface AnsweredTurn extends Turn {
  language: Language;
  /** What was confirmed in this turn, for the outcome column. */
  confirmed: Decision['action'] | null;
}

async function answer(ctx: Context, chat: Conversation, text: string, deadline: number): Promise<AnsweredTurn> {
  const tenant = await getTenant(ctx, chat.tenant_id);
  const env: Env = { now: ctx.now(), cutoffs: ctx.config.cutoffs, reason: chat.reason_code, allowed: chat.settings.actions };
  const today = istNow(env.now).date;

  // STOP is handled before anything that could be slow or fail.
  let facts = understand(text, { asked: askedField(chat.agent_state), language: chat.language }, today);
  const stop = facts.intents.includes('opt_out');
  if (stop) await recordOptOut(ctx, tenant.id, chat.awb);

  // An earlier write may still be open. Finish it first, and tell the customer how it ended.
  await settleShipment(ctx, tenant, chat.awb, Math.min(deadline, Date.now() + ctx.config.tms.deadlineMs));
  const news = stop ? null : await newsAboutOldWrite(ctx, chat, env);
  const state = news?.state ?? chat.agent_state;

  if (facts.address?.pincode) env.pincodeProblem = await pincodeProblem(ctx, tenant, facts.address.pincode);
  let turn = decide(facts, state, env);
  if (turn.unsure) {
    const more = await readWithLlm(ctx, { about: { tenantId: chat.tenant_id, awb: chat.awb, conversationId: chat.id }, text, facts, asked: askedField(state), customer: chat.customer, address: chat.address, today });
    if (more) turn = decide((facts = more), state, env);
  }

  let confirmed: AnsweredTurn['confirmed'] = news?.confirmed ?? null;
  if (turn.decision) {
    const result = await performDecision(ctx, tenant, { awb: chat.awb, conversationId: chat.id, decision: turn.decision, deadline: Math.min(deadline, Date.now() + ctx.config.tms.deadlineMs) });
    if (result.status === 'confirmed') confirmed = turn.decision.action;
    if (result.status === 'rejected' && result.code === 'OPTED_OUT') await recordOptOut(ctx, tenant.id, chat.awb); // they said STOP elsewhere
    const after = afterWrite(turn.decision, result, turn.state, env);
    turn = { ...after, needsHuman: after.needsHuman || turn.needsHuman };
  }
  return {
    ...turn,
    replies: [...(news?.replies ?? []), ...turn.replies],
    needsHuman: turn.needsHuman || news?.needsHuman,
    language: replyLanguage(chat.settings, facts.language ?? chat.language),
    confirmed,
  };
}

/** If we once had to say "it is being confirmed" and now know the result, the customer hears it before anything else. */
async function newsAboutOldWrite(ctx: Context, chat: Conversation, env: Env): Promise<(Turn & { confirmed: Decision['action'] | null }) | null> {
  const decision = chat.agent_state.unsettled;
  if (!decision) return null;
  const [write] = await ctx.db.query('select status, last_error from tms_writes where conversation_id = $1 and action = $2 order by seq desc limit 1', [chat.id, decision.action]);
  if (write?.status !== 'confirmed' && write?.status !== 'rejected') return null;
  const result: WriteResult = write.status === 'confirmed' ? { status: 'confirmed', alreadyDone: false } : { status: 'rejected', code: write.last_error ?? 'UNKNOWN' };
  const turn = afterWrite(decision, result, { ...chat.agent_state, unsettled: null }, env);
  return { ...turn, confirmed: result.status === 'confirmed' ? decision.action : null };
}

export async function pincodeProblem(ctx: Context, tenant: TmsTenant, pincode: string): Promise<Env['pincodeProblem']> {
  try {
    const check = await checkPincode(createTmsClient(ctx, tenant), pincode, { priority: 'live', deadline: Date.now() + 10_000 });
    return check.ok ? null : check.problem;
  } catch (error) {
    // The check is a courtesy. The TMS checks the pincode again when we write the address.
    ctx.log.warn('pincode check skipped', { tenantId: tenant.id, ...errorFields(error) });
    return null;
  }
}

const markHandled = (q: Queryable, messageId: number) => q.query('update messages set handled = true where id = $1', [messageId]);

async function saveTurn(ctx: Context, chat: Conversation, turn: AnsweredTurn, messageId: number): Promise<AgentReply[]> {
  const about = { tenantId: chat.tenant_id, awb: chat.awb, conversationId: chat.id };
  const today = istNow(ctx.now()).date;
  const messages = turn.replies.map((reply) => ({ text: renderFor(chat, reply, turn.language, today) }));
  await ctx.db.tx(async (q) => {
    await markHandled(q, messageId);
    for (const m of messages) await q.query(`insert into messages (conversation_id, sender, body) values ($1, 'agent', $2)`, [chat.id, m.text]);
    await q.query(
      `update conversations set agent_state = $2::jsonb, language = $3, outcome = coalesce($4, outcome),
              state = case when $4::text is null then state else 'resolved' end, updated_at = $5 where id = $1`,
      [chat.id, JSON.stringify(turn.state), turn.language, turn.confirmed, ctx.now()],
    );
    const keys = turn.replies.map((r) => r.key);
    if (turn.needsHuman) await flagForHuman(q, about, keys.includes('not_allowed') ? 'not_allowed' : (keys[0] ?? 'blocked'));
    if (messages.length) await addEvent(q, { ...about, type: 'agent_reply', detail: { templates: keys } });
  });
  return messages;
}

async function flagForHuman(q: Queryable, about: { tenantId: number; awb: string; conversationId: string }, reason: string): Promise<void> {
  const changed = await q.query('update conversations set needs_human = true where id = $1 and not needs_human returning id', [about.conversationId]);
  if (changed.length) await addEvent(q, { ...about, type: 'needs_human', detail: { reason } });
}

export const renderFor = (chat: Conversation, reply: Reply, language: Language, today: string) =>
  render(reply, language, { brand: chat.brand, item: itemName(chat) }, today, chat.settings.tone);

export const conversationLease = (id: string) => `conversation:${id}`;

/** While an address waits for its yes, a new line may correct any part of it. */
function askedField(state: AgentState): AddressField | null {
  if (state.asked === 'line1' || state.asked === 'landmark' || state.asked === 'pincode') return state.asked;
  return state.asked === 'confirm' && state.pending?.action === 'address' ? 'line1' : null;
}

export async function loadConversation(db: Queryable, id: string): Promise<Conversation | null> {
  const [row] = await db.query<Conversation>(
    `select c.*, n.brand, n.reason_code, n.items, n.customer, n.address
     from conversations c join ndrs n on n.tenant_id = c.tenant_id and n.ndr_id = c.ndr_id where c.id = $1`,
    [id],
  );
  return row ? { ...row, settings: await settingsFor(db, row.brand, row.source) } : null;
}

/** Waits for the lease, then runs the work. */
export async function withLease<T>(ctx: Context, name: string, deadline: number, work: () => Promise<T>): Promise<T> {
  for (;;) {
    const owner = await acquireLease(ctx.db, name, Math.max(deadline - Date.now(), 0) + 30_000);
    if (owner) {
      try {
        return await work();
      } finally {
        await releaseLease(ctx.db, name, owner);
      }
    }
    if (Date.now() >= deadline) throw new BusyError();
    await sleep(100);
  }
}
export class BusyError extends Error {
  override name = 'BusyError';
}

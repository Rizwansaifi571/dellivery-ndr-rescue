import { randomUUID } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { receiveMessage, startConversation } from '../../src/agent/service';
import type { Context } from '../../src/context';
import { lookupNdr } from '../../src/ndr/import';
import { addDays, istNow } from '../../src/rules/dates';
import type { World } from '../helpers';

/** Plays customers against the real service and the fake TMS, then compares the TMS with what was expected. */

export type Expected = 'reattempt' | 'address' | 'prepaid' | 'rto' | 'opt_out';
const TMS_EVENTS: Record<Expected, string> = {
  reattempt: 'REATTEMPT_SCHEDULED', address: 'ADDRESS_UPDATED', prepaid: 'PAYMENT_LINK_SENT', rto: 'RTO_CONFIRMED', opt_out: 'CUSTOMER_OPTED_OUT',
};

export interface AgentCase {
  id: string;
  r: 'U' | 'A' | 'F' | 'R' | 'C' | 'X';
  now?: string;
  t: string[];
  do: Expected[];
  day?: number;
  slot?: string;
  line1?: string;
  landmark?: string | null;
  pincode?: string;
  reply?: string;
  human?: boolean;
  lang?: string;
  /** The note the TMS got with the last booking. null: no note at all. */
  note?: string | null;
}
const REASONS = {
  U: 'CUSTOMER_NOT_REACHABLE', A: 'ADDRESS_ISSUE', F: 'FUTURE_DELIVERY_REQUESTED', R: 'CUSTOMER_REFUSED', C: 'COD_NOT_READY', X: 'SOMETHING_NEW',
};

export function loadCases(): AgentCase[] {
  const folder = new URL('.', import.meta.url);
  return readdirSync(folder)
    .filter((f) => f.endsWith('.jsonl'))
    .flatMap((f) => readFileSync(new URL(f, folder), 'utf8').trim().split('\n').map((line) => JSON.parse(line)));
}

export interface Played {
  awb: string;
  conversationId: string;
  /** What the agent answered to each message: the texts and the names of the templates. */
  answers: { texts: string[]; templates: string[] }[];
  writes: Expected[];
  needsHuman: boolean;
  language: string;
}

export async function play(ctx: Context, world: World, reason: string, turns: string[], more: Parameters<World['tms']['add']>[2] = {}): Promise<Played> {
  const awb = world.tms.add(`AWB${randomUUID().slice(0, 8)}`, reason, more);
  const ndr = (await lookupNdr(ctx, world.tenant, awb))!;
  const { conversationId } = await startConversation(ctx, world.tenant, ndr);
  const answers: Played['answers'] = [];
  let lastEvent = 0;
  for (const text of turns) {
    const texts = (await receiveMessage(ctx, conversationId, text))!.map((m) => m.text);
    const events = await ctx.db.query(`select id, detail from events where conversation_id = $1 and type = 'agent_reply' and id > $2 order by id`, [conversationId, lastEvent]);
    lastEvent = events.at(-1)?.id ?? lastEvent;
    answers.push({ texts, templates: events.flatMap((e) => e.detail.templates) });
  }
  const [chat] = await ctx.db.query('select needs_human, language from conversations where id = $1', [conversationId]);
  const writes = Object.entries(TMS_EVENTS).flatMap(([action, event]) => Array<Expected>(world.tms.count(awb, event)).fill(action as Expected));
  return { awb, conversationId, answers, writes, needsHuman: chat!.needs_human, language: chat!.language };
}

/** Returns what is wrong, or nothing. */
export function compareTms(world: World, played: Played, want: Pick<AgentCase, 'do' | 'day' | 'slot' | 'line1' | 'landmark' | 'pincode'>, now: Date): string[] {
  const problems: string[] = [];
  const shipment = world.tms.shipments.get(played.awb)!;
  const check = (name: string, actual: unknown, expected: unknown) => {
    if (expected !== undefined && actual !== expected) problems.push(`${name}: got ${JSON.stringify(actual)}, expected ${JSON.stringify(expected)}`);
  };
  check('writes', [...played.writes].sort().join('+') || 'none', [...want.do].sort().join('+') || 'none');
  check('date', shipment.next_attempt?.date, want.day === undefined ? undefined : addDays(istNow(now).date, want.day));
  const slot = shipment.next_attempt?.slot;
  check('slot', slot, want.slot?.split('|').find((s) => s === slot) ?? want.slot);
  check('line1', shipment.address.line1, want.line1);
  check('landmark', shipment.address.landmark, want.landmark);
  check('pincode', shipment.address.pincode, want.pincode);
  return problems;
}

export async function runCase(ctx: Context, world: World, c: AgentCase): Promise<{ problems: string[]; played: Played }> {
  const played = await play(ctx, world, REASONS[c.r], c.t);
  const problems = compareTms(world, played, c, ctx.now());
  const last = played.answers.at(-1)!;
  if (c.reply === 'silent' ? last.texts.length : c.reply && !last.templates.includes(c.reply)) problems.push(`reply: got ${last.templates.join('+') || 'silence'}, expected ${c.reply}`);
  if (c.human !== undefined && played.needsHuman !== c.human) problems.push(`needs_human: got ${played.needsHuman}`);
  if (c.lang && played.language !== c.lang) problems.push(`language: got ${played.language}, expected ${c.lang}`);
  if (c.note !== undefined) {
    const booked = world.tms.shipments.get(played.awb)!.timeline.filter((t) => t.event === 'REATTEMPT_SCHEDULED').at(-1)?.detail ?? '';
    const note = booked.includes(': ') ? booked.slice(booked.indexOf(': ') + 2) : null;
    if (note !== c.note) problems.push(`note: got ${JSON.stringify(note)}, expected ${JSON.stringify(c.note)}`);
  }
  return { problems, played };
}

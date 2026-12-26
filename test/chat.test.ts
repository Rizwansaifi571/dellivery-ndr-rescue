import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { LANGUAGES, type Language } from '../src/agent/language';
import { quickReplies } from '../src/agent/quick-replies';
import { receiveMessage, startConversation } from '../src/agent/service';
import { newState } from '../src/agent/state';
import { understand } from '../src/agent/understand';
import { type ChatView, readChat, sendChat } from '../src/chat-api';
import type { Context } from '../src/context';
import type { Db } from '../src/db/db';
import { lookupNdr } from '../src/ndr/import';
import { istNow } from '../src/rules/dates';
import { FAKE_CUSTOMER } from './fake-tms';
import { TUESDAY, type World, newWorld, testConfig, testDatabase } from './helpers';

let database: Awaited<ReturnType<typeof testDatabase>>;
let db: Db;
let w: World;
let ctx: Context;
let awb: string;
let id: string;
let n = 0;

beforeAll(async () => {
  database = await testDatabase();
  db = await database.open();
});
afterAll(() => database.close());
beforeEach(async () => {
  w = await newWorld(db);
  ctx = w.instance();
  awb = w.tms.add(`WEB${++n}`);
  id = (await startConversation(ctx, w.tenant, (await lookupNdr(ctx, w.tenant, awb))!)).conversationId;
});

const url = (after = 0) => `http://app.test/api/chat/${id}?after=${after}`;
const read = async (after = 0): Promise<ChatView> => (await readChat(ctx, new Request(url(after)), id)).json();
const post = (body: unknown, to = id, on = ctx) => sendChat(on, new Request(url(), { method: 'POST', body: JSON.stringify(body) }), to);
const say = async (text: string): Promise<ChatView> => (await post({ client_id: randomUUID(), text })).json();
const customerMessages = () => db.query(`select 1 from messages where conversation_id = $1 and sender = 'customer'`, [id]);

describe('sending', () => {
  it('stores and answers a message once, however often it is sent', async () => {
    await say('tomorrow evening');
    const yes = { client_id: randomUUID(), text: 'yes' };
    await Promise.all([post(yes), post(yes), post(yes)]);
    const chat: ChatView = await (await post(yes)).json();
    expect(await customerMessages()).toHaveLength(2);
    expect(chat.messages.filter((m) => m.text.includes('Confirmed!'))).toHaveLength(1);
    expect(w.tms.count(awb, 'REATTEMPT_SCHEDULED')).toBe(1);
  });

  it('a repeat finishes a message whose first try died half-way', async () => {
    const message = { client_id: randomUUID(), text: 'tomorrow evening' };
    const dying = w.instance({ db: { ...db, tx: async (fn) => { const out = await db.tx(fn); if (out) throw new Error('killed'); return out; } } as Db });
    await expect(post(message, id, dying)).rejects.toThrow('killed');
    const chat: ChatView = await (await post(message)).json();
    expect(chat.messages.at(-1)!.text).toMatch(/Shall I book it/);
    expect(await customerMessages()).toHaveLength(1);
  });

  it('refuses bad input', async () => {
    expect((await post({ client_id: 'x', text: 'hi' })).status).toBe(400);
    expect((await post({ client_id: randomUUID(), text: '  ' })).status).toBe(400);
    expect((await post({ client_id: randomUUID(), text: 'x'.repeat(1001) })).status).toBe(400);
    expect((await post({ client_id: randomUUID(), text: 'hi' }, randomUUID())).status).toBe(404);
    expect((await post({ client_id: randomUUID(), text: 'hi' }, 'not-an-id')).status).toBe(404);
  });

  it('allows 20 messages a minute per conversation', async () => {
    // The limit counts in fixed minutes, so start close to it instead of sending 20 messages.
    await db.query(`insert into action_counts select $1, to_timestamp(floor(extract(epoch from clock_timestamp()) / 60) * 60 + s), 20 from (values (0), (60)) t(s)`, [`message:${id}`]);
    expect((await post({ client_id: randomUUID(), text: 'hi' })).status).toBe(429);
    expect(await customerMessages()).toHaveLength(0);
  });
});

describe('reading', () => {
  it('returns only messages after the given id', async () => {
    const first = await read();
    expect(first.messages).toHaveLength(1);
    const next = await say('tomorrow evening');
    expect((await read(first.messages[0]!.id)).messages).toHaveLength(2);
    expect((await read(next.messages.at(-1)!.id)).messages).toEqual([]);
  });

  it('shows no internal and no personal data', async () => {
    await say('tomorrow evening');
    await say('I want to talk to a person');
    const chat = await read();
    expect(Object.keys(chat).sort()).toEqual(['brand', 'language', 'messages', 'quickReplies']);
    for (const m of chat.messages) expect(Object.keys(m).sort()).toEqual(['at', 'clientId', 'from', 'id', 'text']);
    const raw = JSON.stringify(chat);
    for (const secret of [...Object.values(FAKE_CUSTOMER), awb, w.tenant.apiKey, 'needs_human', 'agent_state', 'takeover', 'tenant']) expect(raw).not.toContain(secret);
  });
});

describe('quick replies', () => {
  const env = { now: TUESDAY, cutoffs: testConfig().cutoffs, opening: true };
  const today = istNow(TUESDAY).date;

  it.each(LANGUAGES)('the agent understands every button in %s', (language: Language) => {
    const facts = (text: string) => understand(text, { asked: null, language }, today);
    const pending = { action: 'reattempt', date: today, slot: 'evening' } as const;
    const [yes, change] = quickReplies({ ...newState(''), asked: 'confirm', pending }, language, env);
    expect(facts(yes!).answer).toBe('yes');
    expect(facts(change!).answer).toBe('no');
    expect(quickReplies(newState('CUSTOMER_REFUSED'), language, env).map((t) => facts(t).answer)).toEqual(['yes', 'no']);
    expect(quickReplies(newState(''), language, env).map((t) => [facts(t).day, facts(t).slot])).toEqual([[today, 'afternoon'], [today, 'evening'], ['2026-12-30', 'morning']]);
  });

  it('change with the question, and disappear when none is open', async () => {
    expect((await read()).quickReplies).toHaveLength(3);
    const summary = await say('tomorrow evening');
    expect(summary.quickReplies).toEqual(['Yes', 'No, change it']);
    expect((await say('Yes')).quickReplies).toEqual([]);
    expect((await say('STOP')).quickReplies).toEqual([]);
  });

  it('none for free text questions', async () => {
    expect((await say('my address is wrong')).quickReplies).toEqual([]);
  });
});

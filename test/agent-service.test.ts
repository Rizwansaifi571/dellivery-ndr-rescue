import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { receiveMessage, startConversation } from '../src/agent/service';
import { performAction } from '../src/console/actions';
import type { Context } from '../src/context';
import type { Db } from '../src/db/db';
import { messageEval, startEval } from '../src/eval-api';
import { runOutreach } from '../src/jobs/outreach';
import { runDueReminders } from '../src/jobs/reminders';
import { lookupNdr } from '../src/ndr/import';
import { getTenant, tenantForKey } from '../src/tenants';
import { settleAll } from '../src/writeback/service';
import { loadCases, runCase } from './agent-cases/play';
import { FAKE_CUSTOMER } from './fake-tms';
import { type World, newWorld, testDatabase } from './helpers';

const DESK = { name: 'Asha', demo: false };
let database: Awaited<ReturnType<typeof testDatabase>>;
let db: Db;
let w: World;
let ctx: Context;
let awb: string;
let n = 0;

beforeAll(async () => {
  database = await testDatabase();
  db = await database.open();
});
afterAll(() => database.close());
beforeEach(async () => {
  w = await newWorld(db);
  ctx = w.instance();
  awb = w.tms.add(`CHAT${++n}`);
});

const start = async (id = awb) => startConversation(ctx, w.tenant, (await lookupNdr(ctx, w.tenant, id))!);
const send = async (id: string, text: string, on = ctx) => (await receiveMessage(on, id, text))!.map((m) => m.text).join('\n');
const chatRow = async (id: string) => (await db.query('select * from conversations where id = $1', [id]))[0]!;
const later = (minutes: number) => (w.clock.now = new Date(w.clock.now.getTime() + minutes * 60_000));
const remind = () => runDueReminders(ctx, Date.now() + 5_000);
const fastDeadline = () => w.instance({ config: { ...ctx.config, tms: { ...ctx.config.tms, deadlineMs: 400 } } });

describe('our own cases', () => {
  it.each(loadCases().map((c) => [c.id, c] as const))('%s', async (_id, c) => {
    const world = await newWorld(db, c.now ? new Date(c.now) : undefined);
    expect((await runCase(world.instance(), world, c)).problems).toEqual([]);
  });
});

describe('openings', () => {
  it.each(['CUSTOMER_NOT_REACHABLE', 'ADDRESS_ISSUE', 'FUTURE_DELIVERY_REQUESTED', 'CUSTOMER_REFUSED', 'COD_NOT_READY', 'NEW_CODE'])('%s names brand and item and hides personal data', async (reason) => {
    const { messages } = await start(w.tms.add(`OPEN${++n}`, reason));
    expect(messages).toHaveLength(1);
    expect(messages[0]!.text).toMatch(/Test Brand.*Kurta/);
    expect(messages[0]!.text.match(/\?/g)).toHaveLength(1);
    for (const secret of Object.values(FAKE_CUSTOMER)) expect(messages[0]!.text).not.toContain(secret);
  });
  it.each([['ta', 'Mumbai', /வணக்கம்/], [null, 'Chennai', /^Hi![^]*\nநீங்கள் தமிழிலும்/], ['te', 'Delhi', /^Hi![^]*\nआप हिंदी/], [null, 'Pune', /^Hi![^\n]*$/]])('language %s in %s', async (language, city, expected) => {
    const { messages } = await start(w.tms.add(`OPEN${++n}`, 'CUSTOMER_NOT_REACHABLE', { language, city }));
    expect(messages[0]!.text).toMatch(expected);
  });
});

describe('writes', () => {
  it('two "yes" at the same time book once', async () => {
    const { conversationId: id } = await start();
    await send(id, 'tomorrow evening');
    const answers = await Promise.all([send(id, 'yes'), send(id, 'yes')]);
    expect(w.tms.count(awb, 'REATTEMPT_SCHEDULED')).toBe(1);
    expect(answers.filter((a) => a.includes('Confirmed!'))).toHaveLength(1);
  });

  it('never says "confirmed" while the result is unknown, and tells the customer once it is', async () => {
    const { conversationId: id } = await start();
    await send(id, 'tomorrow evening');
    w.tms.fail('POST', ...Array(20).fill('error_before'));
    const answer = await send(id, 'yes', fastDeadline());
    expect(answer).toMatch(/saved your choice/);
    expect(answer).not.toMatch(/confirmed!/i);
    w.tms.recover();
    expect(await send(id, 'yes')).toMatch(/Confirmed!.*tomorrow/);
    expect(w.tms.count(awb, 'REATTEMPT_SCHEDULED')).toBe(1);
  });

  it('a write finished by the background job is reported too', async () => {
    const { conversationId: id } = await start();
    await send(id, 'tomorrow evening');
    w.tms.fail('POST', ...Array(20).fill('error_before'));
    await send(id, 'yes', fastDeadline());
    w.tms.recover();
    await settleAll(ctx, (t) => getTenant(ctx, t), Date.now() + 5_000);
    expect(await send(id, 'thanks')).toMatch(/Confirmed!/);
    expect(w.tms.count(awb, 'REATTEMPT_SCHEDULED')).toBe(1);
  });

  it('a pincode the TMS refuses only at the write is asked again, and the rest is kept', async () => {
    const { conversationId: id } = await start();
    await send(id, '12 Palm Street, near Church, 400021');
    w.tms.serviceable.delete('400021');
    expect(await send(id, 'yes')).toMatch(/do not deliver to pincode 400021/);
    expect(await send(id, '560038')).toMatch(/12 Palm Street, landmark Church, pincode 560038/);
    expect(await send(id, 'yes')).toMatch(/Confirmed!/);
  });

  it.each(['lost_response', 'lost_response_key_forgotten', 'error_after', 'error_before'] as const)('a booking with a note exists once after %s', async (fault) => {
    const { conversationId: id } = await start();
    await send(id, 'Tomorrow evening. Please leave it with my neighbour');
    w.tms.fail('POST', fault);
    expect(await send(id, 'yes')).toMatch(/Confirmed![^]*leave it with my neighbour/);
    const bookings = w.tms.shipments.get(awb)!.timeline.filter((t) => t.event === 'REATTEMPT_SCHEDULED');
    expect(bookings.map((b) => b.detail)).toEqual(['2026-12-30 evening: Please leave it with my neighbour']);
  });

  it('a new note alone never books the same slot twice, and we do not claim it was sent', async () => {
    const { conversationId: id } = await start();
    await send(id, 'tomorrow evening');
    await send(id, 'yes');
    await send(id, 'tomorrow evening, and call before coming');
    expect(await send(id, 'yes')).toMatch(/a person from our team will pass this on/);
    expect(w.tms.count(awb, 'REATTEMPT_SCHEDULED')).toBe(1);
    expect((await chatRow(id)).needs_human).toBe(true);
  });

  it('a slot that passed between summary and yes is not booked', async () => {
    const { conversationId: id } = await start();
    await send(id, 'today evening');
    later(8 * 60);
    expect(await send(id, 'yes')).not.toMatch(/Confirmed!/);
    expect(w.tms.count(awb, 'REATTEMPT_SCHEDULED')).toBe(0);
  });

  it('sends the city of the pincode, not the old one', async () => {
    const { conversationId: id } = await start();
    await send(id, '12 Palm Street, near Church, 560038');
    await send(id, 'yes');
    expect(w.tms.shipments.get(awb)!.address.city).toBe('Bengaluru');
  });
});

describe('stop, takeover and restarts', () => {
  it('STOP holds even when the TMS is down, with exactly one message', async () => {
    const { conversationId: id } = await start();
    w.tms.fail('POST', ...Array(20).fill('error_before'));
    expect(await receiveMessage(fastDeadline(), id, 'STOP')).toHaveLength(1);
    w.tms.recover();
    expect(await receiveMessage(ctx, id, 'yes')).toEqual([]);
    expect((await chatRow(id)).needs_human).toBe(true);
    expect((await start()).messages).toEqual([]);
  });

  it('saves the message but stays silent while a person has taken over', async () => {
    const { conversationId: id } = await start();
    await performAction(ctx, DESK, id, { type: 'take_over' });
    expect(await send(id, 'tomorrow evening')).toBe('');
    expect(await db.query(`select 1 from messages where conversation_id = $1 and sender = 'customer'`, [id])).toHaveLength(1);
    await performAction(ctx, DESK, id, { type: 'hand_back' });
    expect(await send(id, 'tomorrow evening')).toMatch(/Shall I book it/);
  });

  it('starting again returns the same conversation until the customer has answered', async () => {
    const first = await start();
    expect(await start()).toEqual(first);
    await send(first.conversationId, 'hello');
    const second = await start();
    expect(second.conversationId).not.toBe(first.conversationId);
    expect((await chatRow(first.conversationId)).closed_at).not.toBeNull();
  });

  it('two starts at the same time give one conversation', async () => {
    const [a, b] = await Promise.all([start(), start()]);
    expect(a).toEqual(b);
  });

  it('tells a wrong person nothing, also later', async () => {
    const { conversationId: id } = await start();
    const answers = [await send(id, 'wrong number'), await send(id, 'what did they order?')].join();
    expect(answers).not.toMatch(/Kurta|Test Brand/);
  });
});

describe('reminders', () => {
  beforeEach(() => db.query('update conversations set reminder_due_at = null')); // left over from other tests
  it('one reminder, then a person, then nothing', async () => {
    const { conversationId: id } = await start();
    expect(await remind()).toBe(0);
    later(31);
    expect(await Promise.all([remind(), remind()]).then((r) => r[0]! + r[1]!)).toBe(1);
    expect((await chatRow(id)).needs_human).toBe(false);
    later(31);
    expect(await remind()).toBe(0);
    expect((await chatRow(id)).needs_human).toBe(true);
    later(31);
    expect(await remind()).toBe(0);
    expect(await db.query(`select 1 from messages where conversation_id = $1 and kind = 'reminder'`, [id])).toHaveLength(1);
  });

  it.each(['hello', 'STOP'])('never after the customer wrote "%s"', async (text) => {
    const { conversationId: id } = await start();
    await send(id, text);
    later(60);
    expect(await remind()).toBe(0);
  });

  it('never while a person has taken over', async () => {
    const { conversationId: id } = await start();
    await performAction(ctx, DESK, id, { type: 'take_over' });
    later(60);
    expect(await remind()).toBe(0);
  });
});

describe('outreach', () => {
  const outreach = (perTick = 10) => runOutreach(w.instance({ config: { ...ctx.config, outreachPerTick: perTick } }), Date.now() + 5_000);
  const openOnes = () => db.query('select awb from conversations where tenant_id = $1', [w.tenant.id]);
  beforeEach(async () => {
    await db.query('update tenants set poll_enabled = false');
    await db.query('update tenants set poll_enabled = true where id = $1', [w.tenant.id]);
  });

  it('contacts new open NDRs once, up to the limit', async () => {
    for (const id of ['A', 'B', 'C']) await lookupNdr(ctx, w.tenant, w.tms.add(`${awb}${id}`));
    expect(await outreach(2)).toBe(2);
    expect(await outreach(2)).toBe(1);
    expect(await outreach(2)).toBe(0);
    expect(await openOnes()).toHaveLength(3);
  });

  it('stops for good at the total, also with two ticks at the same moment', async () => {
    for (const id of ['A', 'B', 'C', 'D', 'E']) await lookupNdr(ctx, w.tenant, w.tms.add(`${awb}${id}`));
    const [before] = await db.query(`select count(*)::int as n from conversations where source = 'pilot'`);
    const tick = () => runOutreach(w.instance({ config: { ...ctx.config, outreachPerTick: 2, outreachTotal: before!.n + 3 } }), Date.now() + 10_000);

    await Promise.all([tick(), tick()]);
    await tick();
    expect(await openOnes()).toHaveLength(3);

    // Closed chats still count, and the TMS is not even asked any more.
    await db.query('update conversations set closed_at = now() where tenant_id = $1', [w.tenant.id]);
    const requests = w.tms.requests.length;
    expect(await tick()).toBe(0);
    expect(w.tms.requests).toHaveLength(requests);
  });

  it.each([['2026-12-29T07:59:00+05:30', 0], ['2026-12-29T08:00:00+05:30', 1], ['2026-12-29T20:59:00+05:30', 1], ['2026-12-29T21:00:00+05:30', 0]])('at %s starts %i', async (time, expected) => {
    await lookupNdr(ctx, w.tenant, awb);
    w.clock.now = new Date(time);
    expect(await outreach()).toBe(expected);
  });

  it('skips a customer who opted out on another shipment', async () => {
    const { conversationId: id } = await start();
    await send(id, 'STOP');
    await lookupNdr(ctx, w.tenant, w.tms.add(`${awb}X`));
    expect(await outreach()).toBe(0);
  });

  it('leaves eval tenants alone', async () => {
    await db.query('update tenants set poll_enabled = false');
    await lookupNdr(ctx, w.tenant, awb);
    expect(await outreach()).toBe(0);
  });
});

describe('eval hooks', () => {
  const on = () => w.instance({ config: { ...ctx.config, evalHooksEnabled: true } });
  const post = (body: unknown) => new Request('http://test/', { method: 'POST', body: typeof body === 'string' ? body : JSON.stringify(body) });
  const startHook = (body: unknown, c = on()) => startEval(c, post(body));

  it('a character that Postgres cannot store is dropped, not a crash', async () => {
    const { conversation_id: id } = await (await startHook({ awb, tms_api_key: w.tenant.apiKey })).json();
    const response = await messageEval(on(), post({ text: 'tomorrow\0 evening' }), id);
    expect(response.status).toBe(200);
    expect((await response.json()).messages[0].text).toContain('Shall I book it');
  });
  const key = () => w.tenant.apiKey;

  it('plays a whole conversation in the agreed format', async () => {
    const started = await startHook({ awb, tms_api_key: key() });
    const { conversation_id, messages } = await started.json();
    expect(messages).toEqual([{ text: expect.stringContaining('Kurta') }]);
    await messageEval(on(), post({ text: 'tomorrow evening' }), conversation_id);
    w.tms.fail('POST', 'lost_response');
    const response = await messageEval(on(), post({ text: 'yes' }), conversation_id);
    expect(await response.json()).toEqual({ messages: [{ text: expect.stringContaining('Confirmed!') }] });
    expect(w.tms.count(awb, 'REATTEMPT_SCHEDULED')).toBe(1);
  });

  it('300 chats from one address are all answered: the hooks have no limit per visitor', async () => {
    // The TMS allows 30 requests a minute per key. That limit is raised here, so only our own limits could refuse a chat.
    const c = on();
    c.config = { ...c.config, rateLimit: { ...c.config.rateLimit, max: 100_000 } };
    w.tms.limit.max = 100_000;
    const from = (body: unknown) => new Request('http://test/', { method: 'POST', headers: { 'x-forwarded-for': '10.9.9.9' }, body: JSON.stringify(body) });
    await db.query('delete from action_counts');
    const statuses: number[] = [];
    for (let i = 0; i < 300; i++) {
      const started = await startEval(c, from({ awb: w.tms.add(`MANY${i}`), tms_api_key: key() }));
      const { conversation_id } = await started.json();
      statuses.push(started.status);
      for (const text of ['tomorrow evening', 'yes']) statuses.push((await messageEval(c, from({ text }), conversation_id)).status);
      expect(w.tms.count(`MANY${i}`, 'REATTEMPT_SCHEDULED')).toBe(1);
    }
    expect(statuses).toEqual(Array(900).fill(200));
    expect(await db.query('select name from action_counts')).toEqual([]); // nothing was even counted
  }, 120_000);

  it('answers with the agreed status codes', async () => {
    expect((await startHook({ awb, tms_api_key: key() }, ctx)).status).toBe(404); // flag off
    expect((await startHook('not json')).status).toBe(400);
    expect((await startHook({ awb })).status).toBe(400);
    expect((await startHook({ awb: 'NOPE', tms_api_key: key() })).status).toBe(404);
    expect((await startHook({ awb, tms_api_key: 'ключ' })).status).toBe(401);
    expect((await messageEval(on(), post({ text: 'hi' }), 'nope')).status).toBe(404);
    expect((await messageEval(on(), post({ text: 'hi' }), crypto.randomUUID())).status).toBe(404);
    expect((await messageEval(on(), post({ text: '  ' }), crypto.randomUUID())).status).toBe(400);
  });

  it('401 for a key the TMS refuses, 503 when the TMS stays down', async () => {
    const refuse = { ...on(), fetch: (async () => Response.json({ error: { code: 'UNAUTHORIZED', message: 'x' } }, { status: 401 })) as typeof fetch };
    expect((await startHook({ awb, tms_api_key: key() }, refuse)).status).toBe(401);
    const down = { ...on(), fetch: (async () => { throw new TypeError('fetch failed at secret.internal'); }) as typeof fetch };
    down.config = { ...down.config, tms: { ...down.config.tms, deadlineMs: 300 } };
    const response = await startHook({ awb, tms_api_key: key() }, down);
    expect(response.status).toBe(503);
    expect(await response.text()).not.toMatch(/secret|stack|at /);
  });
});

it('logs contain no names, phones, addresses, keys or message texts', async () => {
  const { conversationId: id } = await start();
  for (const text of ['12 Palm Street, near Church, 400021, call 9876501234', 'yes', 'gibberish zzyzx', 'STOP']) await send(id, text);
  const logs = w.logs.join('\n');
  expect(logs.length).toBeGreaterThan(100);
  for (const secret of [...Object.values(FAKE_CUSTOMER), w.tenant.apiKey, 'Palm', 'Church', '400021', 'zzyzx']) expect(logs).not.toContain(secret);
  const events = JSON.stringify(await db.query(`select detail from events where tenant_id = $1 and source = 'app'`, [w.tenant.id]));
  expect(events).not.toMatch(/Palm|Church|zzyzx/);
});

it('tenants created for the test hooks are never polled', async () => {
  await tenantForKey(ctx, 'tms_eval', { name: 'eval' });
  expect((await db.query(`select poll_enabled from tenants where name = 'eval'`)).every((t) => !t.poll_enabled)).toBe(true);
});

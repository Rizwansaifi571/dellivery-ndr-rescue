import { randomUUID } from 'node:crypto';
import { globSync } from 'node:fs';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { type Source, receiveMessage, startConversation } from '../src/agent/service';
import { readChat } from '../src/chat-api';
import { act as act_, details, login } from '../src/console/api';
import { type ConsoleAction, performAction } from '../src/console/actions';
import { type Metrics, getMetrics } from '../src/console/metrics';
import { filterSchema, getDetails, getOverview, maskPhone } from '../src/console/queries';
import { COOKIE, type Session, createSession, readSession } from '../src/console/session';
import type { Context } from '../src/context';
import type { Db } from '../src/db/db';
import { lookupNdr } from '../src/ndr/import';
import { FAKE_CUSTOMER } from './fake-tms';
import { type World, newWorld, sleep, testDatabase } from './helpers';

let database: Awaited<ReturnType<typeof testDatabase>>;
let db: Db;
let w: World;
let ctx: Context;
let n = 0;
const ASHA: Session = { name: 'Asha', demo: false };
const DEMO: Session = { name: 'Demo user', demo: true };

beforeAll(async () => {
  database = await testDatabase();
  db = await database.open();
});
afterAll(() => database.close());
beforeEach(async () => {
  w = await newWorld(db);
  ctx = w.instance();
});

const start = async (source: Source = 'demo', awb = w.tms.add(`DESK${++n}`)) => {
  const { conversationId: id } = await startConversation(ctx, w.tenant, (await lookupNdr(ctx, w.tenant, awb))!, { source });
  return { id, awb };
};
const customer = async (id: string, text: string) => (await receiveMessage(ctx, id, text))!.map((m) => m.text).join('\n');
const act = (id: string, action: ConsoleAction, by = ASHA, on = ctx) => performAction(on, by, id, action);
const reply = (text: string): ConsoleAction => ({ type: 'reply', client_id: randomUUID(), text });
const book = (date: string, slot: 'morning' | 'evening' = 'evening'): ConsoleAction => ({ type: 'decide', decision: { action: 'reattempt', date, slot } });
const said = async (id: string, sender: string) => (await db.query('select body from messages where conversation_id = $1 and sender = $2 order by messages.id', [id, sender])).map((m) => m.body);

describe('access', () => {
  const withConsole = (demoAccess = true, password = 'a long test password') => w.instance({ config: { ...ctx.config, console: { password, demoAccess } } });
  const loginAs = (on: Context, body: unknown) => login(on, new Request('https://app.test/api/console/login', { method: 'POST', body: JSON.stringify(body), headers: { 'x-forwarded-for': randomUUID() } }));

  it('every console API route refuses a request without a valid login', async () => {
    (globalThis as { appContext?: unknown }).appContext = Promise.resolve(withConsole());
    const files = globSync('app/api/console/**/route.ts').map((f) => f.replaceAll('\\', '/')).filter((f) => !/\/(login|logout)\//.test(f));
    expect(files.length).toBeGreaterThanOrEqual(3);
    const forged = createSession({ ...ctx.config, encryptionKey: Buffer.alloc(32, 1) }, ASHA, w.clock.now);
    for (const file of files) {
      const route = await import(/* @vite-ignore */ `../${file}`);
      const methods = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'].filter((m) => route[m]);
      expect(methods.length).toBeGreaterThan(0);
      for (const method of methods) {
        for (const cookie of ['', `${COOKIE}=x.y`, `${COOKIE}=${forged}`]) {
          const response: Response = await route[method](new Request('https://app.test/', { method, headers: { cookie } }), { params: Promise.resolve({ id: randomUUID() }) });
          expect(`${file} ${method} ${response.status}`).toBe(`${file} ${method} 401`);
        }
      }
    }
  });

  it('every console page except login checks the session', async () => {
    const { readFileSync } = await import('node:fs');
    const pages = globSync('app/console/**/page.tsx').map((f) => f.replaceAll('\\', '/')).filter((f) => !f.includes('/login/'));
    expect(pages.length).toBeGreaterThanOrEqual(2);
    for (const page of pages) expect(`${page}: ${/await requireSession\(/.test(readFileSync(page, 'utf8'))}`).toBe(`${page}: true`);
  });

  it('the right password gives a protected cookie, a wrong one does not', async () => {
    const good = await loginAs(withConsole(), { name: 'Asha', password: 'a long test password' });
    expect(good.headers.get('set-cookie')).toMatch(/HttpOnly; SameSite=Lax; .*Secure/);
    const value = good.headers.get('set-cookie')!.match(/=([^;]+)/)![1];
    expect(readSession(withConsole().config, value, w.clock.now)).toEqual(ASHA);
    expect(readSession(withConsole().config, value, new Date(w.clock.now.getTime() + 13 * 3_600_000))).toBeNull();
    expect(readSession(withConsole(true, 'another password').config, value, w.clock.now)).toBeNull();
    expect((await loginAs(withConsole(), { name: 'Asha', password: 'wrong' })).status).toBe(401);
    expect((await loginAs(ctx, { name: 'Asha', password: 'undefined' })).status).toBe(401); // no password is set
  });

  it('demo access works only while it is switched on', async () => {
    const cookie = (await loginAs(withConsole(), { demo: true })).headers.get('set-cookie')!.match(/=([^;]+)/)![1];
    expect(readSession(withConsole().config, cookie, w.clock.now)).toEqual(DEMO);
    expect(readSession(withConsole(false).config, cookie, w.clock.now)).toBeNull();
    expect((await loginAs(withConsole(false), { demo: true })).status).toBe(403);
  });

  it('demo visitors can look at test-hook and pilot chats but not change them', async () => {
    for (const source of ['test_hook', 'pilot'] as const) {
      const { id } = await start(source);
      for (const action of [{ type: 'take_over' }, { type: 'refresh' }, book('2026-12-30')] as ConsoleAction[]) expect(await act(id, action, DEMO)).toMatchObject({ error: 'demo_may_not_change' });
      expect(await getDetails(ctx, DEMO, id, null)).toMatchObject({ mayChange: false });
    }
    expect(await act((await start('simulated')).id, { type: 'take_over' }, DEMO)).toEqual({ ok: true });
  });
});

describe('takeover', () => {
  it('stops the agent, and a new message waits for the person', async () => {
    const { id, awb } = await start();
    await act(id, { type: 'take_over' });
    await act(id, { type: 'handled' });
    expect(await customer(id, 'tomorrow evening')).toBe('');
    expect(await getDetails(ctx, ASHA, id, null)).toMatchObject({ needsHuman: true, takenOver: true });
    await act(id, reply('Hello, this is Asha.'));
    expect(await said(id, 'human')).toEqual(['Hello, this is Asha.']);
    expect(await said(id, 'agent')).toHaveLength(1); // only the opening
    expect(w.tms.count(awb, 'REATTEMPT_SCHEDULED')).toBe(0);
  });

  it('a yes meant for the person never confirms what the agent asked before', async () => {
    const { id, awb } = await start();
    await customer(id, 'tomorrow evening');
    await act(id, { type: 'take_over' });
    await act(id, { type: 'hand_back' });
    await customer(id, 'yes');
    expect(w.tms.count(awb, 'REATTEMPT_SCHEDULED')).toBe(0);
  });

  it('waits until the agent has finished, so both never answer at once', async () => {
    const { id } = await start();
    await customer(id, 'tomorrow evening');
    w.tms.fail('POST', 'slow');
    const answering = customer(id, 'yes');
    await sleep(80);
    const takingOver = act(id, { type: 'take_over' }).then(() => 'person');
    expect(await Promise.race([answering.then(() => 'agent'), takingOver])).toBe('agent');
    await takingOver;
    expect(await customer(id, 'and now?')).toBe('');
  });

  it('writing needs a takeover', async () => {
    const { id } = await start();
    expect(await act(id, reply('hi'))).toMatchObject({ error: 'not_taken_over' });
    expect(await act(id, book('2026-12-30'))).toMatchObject({ error: 'not_taken_over' });
  });

  it('a double click sends the reply once', async () => {
    const { id } = await start();
    await act(id, { type: 'take_over' });
    const twice = reply('One moment please.');
    await Promise.all([act(id, twice), act(id, twice)]);
    expect(await said(id, 'human')).toHaveLength(1);
  });

  it('is refused after an opt-out', async () => {
    const { id, awb } = await start();
    await act(id, { type: 'take_over' });
    expect(await customer(id, 'STOP')).toMatch(/will not get any more messages/); // STOP counts even now
    expect(w.tms.shipments.get(awb)!.opted_out).toBe(true);
    expect(await act(id, reply('Please come back'))).toMatchObject({ error: 'opted_out' });
    expect(await act(id, book('2026-12-30'))).toMatchObject({ error: 'opted_out' });
    expect(w.tms.count(awb, 'REATTEMPT_SCHEDULED')).toBe(0);
  });
});

describe('decisions by a person', () => {
  it('sends the note the customer gave the agent, and shows it', async () => {
    const { id, awb } = await start();
    await customer(id, 'please call 98765 01234 before coming');
    await act(id, { type: 'take_over' });
    expect(await act(id, book('2026-12-30'))).toEqual({ ok: true });
    expect(w.tms.shipments.get(awb)!.timeline.at(-1)!.detail).toBe('2026-12-30 evening: please call before coming');
    const details = JSON.stringify(await getDetails(ctx, ASHA, id, null));
    expect(details).toContain('Note for the courier');
    expect(details).toContain('Wed 30 Dec, evening. Note: please call before coming');
  });

  it('books through the same path, tells the customer and names the person', async () => {
    const { id, awb } = await start('demo', w.tms.add(`DESK${++n}`, 'CUSTOMER_NOT_REACHABLE', { language: 'hi' }));
    await act(id, { type: 'take_over' });
    expect(await act(id, book('2026-12-30'))).toEqual({ ok: true });
    expect(w.tms.shipments.get(awb)!.next_attempt).toEqual({ date: '2026-12-30', slot: 'evening' });
    expect((await said(id, 'human')).join()).toMatch(/बुधवार/);
    const details = await getDetails(ctx, ASHA, id, null);
    expect(JSON.stringify(details)).toContain('Re-attempt: decided by Asha');
    expect(details).toMatchObject({ shipment: { status: 'REATTEMPT_SCHEDULED' } });
    expect((details as { timeline: unknown[] }).timeline).toContainEqual(expect.objectContaining({ from: 'tms', text: 'Re-attempt scheduled', detail: 'Wed 30 Dec, evening' })); // without pressing Refresh
  });

  it.each([['2027-01-03', 'TOO_FAR'], ['2026-12-28', 'PAST_DATE'], ['2026-02-30', 'BAD_DATE']])('refuses the date %s', async (date, error) => {
    const { id, awb } = await start();
    await act(id, { type: 'take_over' });
    expect(await act(id, book(date))).toMatchObject({ ok: false, error });
    expect(w.tms.count(awb, 'REATTEMPT_SCHEDULED')).toBe(0);
  });

  it('refuses Sundays and slots that have passed', async () => {
    w.clock.now = new Date('2026-12-31T05:00:00Z'); // Thursday 10:30
    const { id } = await start();
    await act(id, { type: 'take_over' });
    expect(await act(id, book('2027-01-03'))).toMatchObject({ error: 'SUNDAY' });
    expect(await act(id, book('2026-12-31', 'morning'))).toMatchObject({ error: 'SLOT_PASSED', suggestion: { date: '2027-01-01', slot: 'morning' } });
  });

  it('checks the pincode of an address', async () => {
    const { id, awb } = await start();
    await act(id, { type: 'take_over' });
    const address = (pincode: string): ConsoleAction => ({ type: 'decide', decision: { action: 'address', line1: '12 Sample Road', landmark: null, pincode } });
    expect(await act(id, address('4000'))).toMatchObject({ error: 'NOT_SIX_DIGITS' });
    expect(await act(id, address('999999'))).toMatchObject({ error: 'NOT_SERVICEABLE' });
    expect(await act(id, address('400021'))).toEqual({ ok: true });
    expect(w.tms.count(awb, 'ADDRESS_UPDATED')).toBe(1);
  });

  it('can switch to prepaid and confirm a return', async () => {
    const { id, awb } = await start();
    await act(id, { type: 'take_over' });
    expect(await act(id, { type: 'decide', decision: { action: 'prepaid' } })).toEqual({ ok: true });
    expect(await act(id, { type: 'decide', decision: { action: 'rto' } })).toEqual({ ok: true });
    expect(w.tms.shipments.get(awb)).toMatchObject({ payment_mode: 'PREPAID_PENDING', status: 'RTO_CONFIRMED' });
  });
});

describe('lists and details', () => {
  const list = (filters: Record<string, string>) => getOverview(ctx, filterSchema.parse(filters));

  it('shows chats that need a person first and filters them', async () => {
    const calm = await start('simulated');
    const urgent = await start('simulated');
    await customer(urgent.id, 'I want to talk to a person');
    await customer(calm.id, 'tomorrow evening');
    const all = await list({ awb: 'desk', source: 'simulated' });
    const awbs = all.rows.map((r) => r.awb);
    expect(awbs).toContain(urgent.awb);
    expect(awbs.indexOf(urgent.awb)).toBeLessThan(awbs.indexOf(calm.awb));
    expect((await list({ awb: calm.awb, needs: '1' })).rows).toEqual([]);
    expect((await list({ awb: calm.awb, status: 'talking' })).rows).toMatchObject([{ awb: calm.awb, status: 'talking', source: 'simulated' }]);
    expect((await list({ awb: calm.awb, language: 'ta' })).total).toBe(0);
    expect((await list({ awb: '%' })).total).toBe(0); // not a wildcard
    expect((await list({ status: 'nonsense', page: '-1' })).total).toBeGreaterThan(1);
  });

  it('sorts by the last message and counts the tabs, but only if asked', async () => {
    const urgent = await start('simulated');
    const calm = await start('simulated');
    const done = await start('simulated');
    const silent = await start('simulated');
    await customer(urgent.id, 'I want to talk to a person');
    await customer(done.id, 'tomorrow evening');
    await customer(done.id, 'yes');
    await customer(calm.id, 'tomorrow evening');
    for (const [i, chat] of [silent, urgent, done, calm].entries()) await db.query(`update messages set created_at = now() + ($2 || ' minutes')::interval where conversation_id = $1`, [chat.id, String(i)]);
    const mine = (o: { rows: { awb: string }[] }) => o.rows.map((r) => r.awb).filter((awb) => [urgent, calm, done, silent].some((c) => c.awb === awb));

    const plain = await list({ source: 'simulated' });
    expect(plain).not.toHaveProperty('tabs');
    expect(mine(plain)[0]).toBe(urgent.awb);
    const inbox = await list({ source: 'simulated', sort: 'newest', tabs: '1' });
    expect(mine(inbox)).toEqual([calm.awb, done.awb, urgent.awb, silent.awb]);
    for (const [tab, filter] of [['all', {}], ['needs', { needs: '1' }], ['talking', { status: 'talking' }], ['resolved', { status: 'resolved' }]] as const) {
      expect(`${tab} ${inbox.tabs![tab]}`).toBe(`${tab} ${(await list({ source: 'simulated', ...filter })).total}`);
    }
    // The tabs keep their counts while one of them is open.
    expect((await list({ source: 'simulated', tabs: '1', needs: '1' })).tabs).toEqual(inbox.tabs);
    expect((await list({ awb: done.awb, tabs: '1' })).tabs).toEqual({ all: 1, needs: 0, talking: 0, resolved: 1 });
    expect((await list({ sort: 'id; drop table events', awb: done.awb })).total).toBe(1);
  });

  it('never shows the conversation id, because whoever has it can write as the customer', async () => {
    const { id, awb } = await start('test_hook');
    const on = w.instance({ config: { ...ctx.config, console: { password: 'a long test password', demoAccess: true } } });
    const as = (session: Session, body?: unknown) =>
      new Request('https://app.test/', { method: body ? 'POST' : 'GET', headers: { cookie: `${COOKIE}=${createSession(on.config, session, w.clock.now)}` }, body: body ? JSON.stringify(body) : undefined });
    const overview = await list({ awb });
    const consoleId = overview.rows[0]!.id;
    const shown = await (await details(on, as(DEMO), consoleId)).text();
    expect(shown).toContain(awb);
    expect(JSON.stringify(overview) + shown).not.toContain(id);
    expect(await receiveMessage(ctx, consoleId, 'STOP')).toBeNull();
    expect((await readChat(ctx, as(DEMO), consoleId)).status).toBe(404);
    expect((await act_(on, as(DEMO, { type: 'take_over' }), consoleId)).status).toBe(403);
    expect((await act_(on, as(ASHA, { type: 'take_over' }), consoleId)).status).toBe(200);
  });

  it('limits how often one chat is read from the TMS', async () => {
    const { id } = await start();
    const results = [];
    for (let i = 0; i < 7; i++) results.push(await act(id, { type: 'refresh' }));
    expect(results[5]).toEqual({ ok: true });
    expect(results[6]).toMatchObject({ ok: false, error: 'too_many_refreshes' });
  });

  it('never shows the phone number, and says "unchanged" when nothing happened', async () => {
    const { id } = await start();
    const details = (await getDetails(ctx, ASHA, id, null)) as { version: string };
    expect(JSON.stringify(details)).not.toContain(FAKE_CUSTOMER.phone);
    expect(JSON.stringify(details)).toContain('••234');
    expect(maskPhone('123')).toBe('hidden');
    expect(await getDetails(ctx, ASHA, id, details.version)).toBe('unchanged');
    await customer(id, 'hello');
    expect(await getDetails(ctx, ASHA, id, details.version)).not.toBe('unchanged');
  });
});

describe('metrics', () => {
  it('match a small dataset that we can count by hand', async () => {
    await db.query(`update conversations set source = 'test_hook' where source = 'pilot'`); // leftovers of other tests
    const chats = await Promise.all(Array.from({ length: 8 }, () => start('pilot')));
    const [booked, address, laterReturned, returnedOutside, refused, stopped, silent, person] = chats as [typeof chats[0], ...typeof chats];
    await customer(booked!.id, 'tomorrow evening'); await customer(booked!.id, 'yes');
    await customer(address!.id, '12 Sample Road, near temple, 400021'); await customer(address!.id, 'yes');
    // A rescue that later became a return, once through us and once by somebody else in the TMS.
    await customer(laterReturned!.id, 'tomorrow evening'); await customer(laterReturned!.id, 'yes');
    await customer(laterReturned!.id, 'cancel it, I do not want it'); await customer(laterReturned!.id, 'yes');
    await customer(returnedOutside!.id, 'tomorrow evening'); await customer(returnedOutside!.id, 'yes');
    await db.query(`insert into events (tenant_id, awb, source, type, occurred_at) values ($1, $2, 'tms', 'RTO_CONFIRMED', clock_timestamp() + interval '1 hour')`, [w.tenant.id, returnedOutside!.awb]);
    await customer(refused!.id, 'I never ordered this'); await customer(refused!.id, 'yes');
    await customer(stopped!.id, 'STOP');
    await customer(person!.id, 'I want to talk to a person');
    expect(silent).toBeDefined();
    await db.query(`insert into llm_calls (conversation_id, provider, model, input_tokens, output_tokens, ms, ok) values ($1, 'gemini', 'm', 1000000, 100000, 1, true)`, [person!.id]);
    // Make the times exact: results 10, 20, 30, 40 and 50 minutes after the first message; the failed attempt was an hour earlier.
    const resolved = [booked, address, laterReturned, returnedOutside, refused];
    for (const [i, chat] of resolved.entries()) {
      const [first] = await db.query('select min(created_at) as at from messages where conversation_id = $1', [chat!.id]);
      await db.query(`update tms_writes set updated_at = $2::timestamptz + ($3 || ' minutes')::interval + seq * interval '1 microsecond' where conversation_id = $1`, [chat!.id, first!.at, String((i + 1) * 10)]);
      await db.query(`update ndrs set attempted_at = $2::timestamptz - interval '1 hour' where tenant_id = $1 and awb = $3`, [w.tenant.id, first!.at, chat!.awb]);
    }

    const config = { ...ctx.config, costs: { messagingRs: 0.8, usdInr: 100 } };
    const m: Metrics = await getMetrics(db, config, { source: 'pilot', since: null });
    expect(m).toMatchObject({ contacted: 8, replied: 7, resolved: 5, rescued: 2, returned: 3, optedOut: 1, needsHuman: 1 });
    expect(m.secondsFromFirstMessage).toBeCloseTo(30 * 60, 0);
    expect(m.secondsFromFailedAttempt).toBeCloseTo(90 * 60, 0);
    // 1M input tokens at $0.30 and 0.1M output at $2.50 = $0.55 = Rs 55. Messages: 8 x Rs 0.80. Two rescued shipments.
    expect(m.llmRs).toBeCloseTo(55);
    expect(m.messagingRs).toBeCloseTo(6.4);
    expect(m.rsPerRescue).toBeCloseTo(61.4 / 2);

    expect(await getMetrics(db, config, { source: 'pilot', since: new Date(Date.now() + 86_400_000) })).toMatchObject({ contacted: 0, rescued: 0, secondsFromFirstMessage: null, rsPerRescue: null });
  });
});

import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { type Source, receiveMessage, startConversation } from '../src/agent/service';
import { type BrandSettings, DEFAULT_SETTINGS, listBrands, saveBrand } from '../src/brands';
import { readBrands, writeBrand } from '../src/console/api';
import { performAction } from '../src/console/actions';
import { COOKIE, type Session, createSession } from '../src/console/session';
import type { Context } from '../src/context';
import type { Db } from '../src/db/db';
import { lookupNdr } from '../src/ndr/import';
import { type World, newWorld, testDatabase } from './helpers';

let database: Awaited<ReturnType<typeof testDatabase>>;
let db: Db;
let w: World;
let ctx: Context;
let n = 0;
let brand = '';
const ASHA: Session = { name: 'Asha', demo: false };

beforeAll(async () => {
  database = await testDatabase();
  db = await database.open();
});
afterAll(() => database.close());
beforeEach(async () => {
  w = await newWorld(db);
  ctx = w.instance({ config: { ...w.instance().config, console: { password: 'a long test password', demoAccess: true } } });
});

/** Starts a chat for a brand of its own with these settings. */
async function chat(settings: Partial<BrandSettings>, { source = 'demo' as Source, reason = 'CUSTOMER_NOT_REACHABLE', language = 'en' } = {}) {
  const awb = w.tms.add(`BRAND${++n}`);
  brand = `Brand ${n}`;
  const ndr = { ...(await lookupNdr(ctx, w.tenant, awb))!, brand, reason_code: reason };
  await db.query('update ndrs set brand = $2, reason_code = $3 where awb = $1', [awb, brand, reason]);
  await saveBrand(ctx, ASHA, brand, { ...DEFAULT_SETTINGS, ...settings });
  const { conversationId: id, messages } = await startConversation(ctx, w.tenant, { ...ndr, customer: { ...ndr.customer, preferred_language: language } }, { source });
  const say = async (text: string) => (await receiveMessage(ctx, id, text))!.map((m) => m.text).join('\n');
  const needsHuman = async () => (await db.query('select needs_human from conversations where id = $1', [id]))[0]!.needs_human;
  return { id, awb, opening: messages[0]!.text, say, needsHuman, shipment: () => w.tms.shipments.get(awb)! };
}
const without = (...off: string[]) => ({ actions: DEFAULT_SETTINGS.actions.filter((a) => !off.includes(a)) });
const writes = async (awb: string) => (await db.query('select action from tms_writes where awb = $1', [awb])).map((r) => r.action);

describe('allowed actions', () => {
  it.each([
    ['prepaid', ['I want to pay online', 'yes', 'yes please']],
    ['rto', ['cancel the order, I do not want it', 'yes', 'haan']],
    ['reattempt', ['tomorrow evening', 'yes', 'haan']],
    ['address', ['my address is wrong', '12 Palm Street, near Church, 400021', 'yes', 'yes']],
  ])('%s switched off: nothing is written, a person is asked', async (action, turns) => {
    const c = await chat(without(action));
    expect(await c.say(turns[0]!)).toContain('person from our team');
    for (const turn of turns.slice(1)) await c.say(turn);
    expect(await writes(c.awb)).toEqual([]);
    expect(await c.needsHuman()).toBe(true);
  });

  it('switched off between the summary and the yes: the yes writes nothing', async () => {
    const c = await chat({});
    expect(await c.say('tomorrow evening')).toContain('Shall I book it');
    await saveBrand(ctx, ASHA, brand, { ...DEFAULT_SETTINGS, ...without('reattempt') });
    expect(await c.say('yes')).toContain('person from our team');
    expect(await writes(c.awb)).toEqual([]);
  });

  it('the rest still works, and a person may do everything', async () => {
    const c = await chat(without('rto', 'prepaid', 'address'));
    await c.say('I want to pay online');
    await c.say('tomorrow evening');
    expect(await c.say('yes')).toContain('Confirmed');
    await performAction(ctx, ASHA, c.id, { type: 'take_over' });
    expect(await performAction(ctx, ASHA, c.id, { type: 'decide', decision: { action: 'prepaid' } })).toEqual({ ok: true });
    expect(await writes(c.awb)).toEqual(['reattempt', 'prepaid']);
  });

  it('STOP works even if every action is off', async () => {
    const c = await chat({ actions: [] });
    await c.say('STOP');
    expect(c.shipment().opted_out).toBe(true);
    expect(await writes(c.awb)).toEqual(['opt_out']);
  });

  it('the opening asks for nothing the agent may not do', async () => {
    expect((await chat(without('address'), { reason: 'ADDRESS_ISSUE' })).opening).not.toContain('pincode');
    expect((await chat(without('prepaid'), { reason: 'COD_NOT_READY' })).opening).not.toContain('online');
    expect((await chat({}, { reason: 'ADDRESS_ISSUE' })).opening).toContain('pincode');
  });
});

it('eval hook chats ignore the settings of the brand', async () => {
  const c = await chat({ tone: 'formal', actions: [], languages: ['ta'] }, { source: 'test_hook' });
  expect(c.opening).toMatch(/^Hi! /);
  await c.say('tomorrow evening');
  expect(await c.say('yes')).toContain('Confirmed!');
  expect(await writes(c.awb)).toEqual(['reattempt']);
});

it('tone and languages change the wording, not what is understood', async () => {
  const formal = await chat({ tone: 'formal' });
  expect(formal.opening).toMatch(/^Dear customer, /);
  await formal.say('tomorrow evening');
  expect(await formal.say('yes')).toMatch(/^Your delivery is confirmed for tomorrow/);

  const noTamil = await chat({ languages: ['en', 'hi'] }, { language: 'ta' });
  expect(noTamil.opening).toMatch(/^Hi! /);
  expect(await noTamil.say('நாளை மாலை')).toContain('Shall I book it');
  expect(await noTamil.say('कल शाम')).toMatch(/[\u0900-\u097f]/);
  expect((await chat({ languages: ['hi'] }, { language: 'ta' })).opening).toMatch(/^नमस्ते/);
});

describe('changing the settings', () => {
  const call = (route: typeof writeBrand, session: Session, body?: unknown) =>
    route(ctx, new Request('https://app.test/', { method: body ? 'POST' : 'GET', headers: { cookie: `${COOKIE}=${createSession(ctx.config, session, w.clock.now)}` }, body: body ? JSON.stringify(body) : undefined }));
  const changes = async () => (await listBrands(db)).find((b) => b.brand === brand)!.changes;

  it('records the author and what changed, but not a save without a change', async () => {
    await chat({});
    const formal = { brand, ...DEFAULT_SETTINGS, tone: 'formal' };
    expect((await call(writeBrand, ASHA, formal)).status).toBe(200);
    expect((await call(writeBrand, ASHA, formal)).status).toBe(200);
    expect(await changes()).toMatchObject([{ by: 'Asha', before: { tone: 'friendly' }, after: { tone: 'formal' } }]);
  });

  it('a demo visitor may look but not edit', async () => {
    await chat({});
    const demo = { name: 'Demo user', demo: true };
    expect(await (await call(readBrands, demo)).json()).toMatchObject({ mayEdit: false });
    expect((await call(writeBrand, demo, { brand, ...DEFAULT_SETTINGS, actions: [] })).status).toBe(403);
    expect(await changes()).toEqual([]);
  });

  it('refuses no language, an unknown action (also opt_out) and an unknown brand', async () => {
    await chat({});
    expect((await call(writeBrand, ASHA, { brand, ...DEFAULT_SETTINGS, languages: [] })).status).toBe(400);
    expect((await call(writeBrand, ASHA, { brand, ...DEFAULT_SETTINGS, actions: ['opt_out'] })).status).toBe(400);
    expect((await call(writeBrand, ASHA, { ...DEFAULT_SETTINGS, brand: 'Nobody' })).status).toBe(404);
  });
});

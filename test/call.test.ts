import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { LANGUAGES } from '../src/agent/language';
import { startConversation } from '../src/agent/service';
import { understand } from '../src/agent/understand';
import { type CallView, readCall, stepCall } from '../src/call';
import { CALL_WORDS } from '../src/call-words';
import { sendChat } from '../src/chat-api';
import { shipmentTimeline } from '../src/console/timeline';
import type { Context } from '../src/context';
import type { Db } from '../src/db/db';
import { runDueReminders } from '../src/jobs/reminders';
import { lookupNdr } from '../src/ndr/import';
import { type World, newWorld, testDatabase } from './helpers';

let database: Awaited<ReturnType<typeof testDatabase>>;
let db: Db;
let w: World;
let ctx: Context;
let id: string;
let awb: string;
let n = 0;

beforeAll(async () => {
  database = await testDatabase();
  db = await database.open();
});
afterAll(() => database.close());
beforeEach(async () => {
  await db.query('update conversations set reminder_due_at = null'); // chats of earlier tests stay out of the way
  w = await newWorld(db);
  ctx = w.instance();
  awb = w.tms.add(`CALL${++n}`);
  id = (await startConversation(ctx, w.tenant, (await lookupNdr(ctx, w.tenant, awb))!, { source: 'demo' })).conversationId;
});

const later = async () => {
  w.clock.now = new Date(w.clock.now.getTime() + 31 * 60_000);
  await runDueReminders(ctx, Date.now() + 5_000);
};
const request = (body?: unknown) => new Request('http://app.test/', body ? { method: 'POST', body: JSON.stringify(body) } : undefined);
const step = (name: string, on = id) => stepCall(ctx, request({ step: name }), on);
const view = async (): Promise<CallView> => (await readCall(ctx, request(), id)).json();
const say = async (text: string) => ((await (await sendChat(ctx, request({ client_id: randomUUID(), text }), id)).json()) as CallView).messages.at(-1)!.text;
const person = async () => (await db.query('select needs_human from conversations where id = $1', [id]))[0]!.needs_human;
const steps = async () => (await db.query(`select type from events where conversation_id = $1 and type like 'call_%' order by id`, [id])).map((e) => e.type);

describe('browser call', () => {
  it('is only for a customer who did not answer the reminder', async () => {
    expect((await step('ring')).status).toBe(409); // no reminder yet
    await later();
    expect((await step('answer')).status).toBe(409); // it does not ring yet
    await say('tomorrow evening');
    expect((await step('ring')).status).toBe(409); // has answered
    expect((await step('ring', randomUUID())).status).toBe(404);
  });

  it('books a slot with the same summary, the same yes and one write', async () => {
    await later();
    expect((await step('ring')).status).toBe(200);
    await Promise.all([step('answer'), step('answer')]);
    expect(await say((await view()).quickReplies[0]!)).toContain('Shall I book it');
    expect(w.tms.shipments.get(awb)!.status).toBe('NDR'); // nothing is written before the yes
    expect(await say('Yes')).toContain('Confirmed');
    await step('end');
    expect(w.tms.shipments.get(awb)!.status).toBe('REATTEMPT_SCHEDULED');
    expect(await steps()).toEqual(['call_started', 'call_answered', 'call_ended']);
    expect(await person()).toBe(false);
    const timeline = (await shipmentTimeline(db, w.tenant.id, awb, 90)).map((t) => t.text);
    expect(timeline).toContain('Customer took the browser call');
  });

  it('STOP in a call opts out and rules out another call', async () => {
    await later();
    await step('ring');
    await step('answer');
    await say('STOP');
    await step('end');
    expect(w.tms.shipments.get(awb)!.opted_out).toBe(true);
    expect((await step('ring')).status).toBe(409);
  });

  it.each([[['ring', 'miss'], 'call_missed'], [['ring', 'answer', 'end'], 'call_ended']])('%j without a result goes to a person', async (names, reason) => {
    await later();
    for (const name of names) await step(name);
    expect(await person()).toBe(true);
    expect(await db.query(`select detail from events where conversation_id = $1 and type = 'needs_human'`, [id])).toEqual([{ detail: { reason } }]);
  });

  it('a browser that is simply closed also ends with a person', async () => {
    await later();
    await step('ring');
    await step('answer');
    expect(await person()).toBe(false);
    await later();
    expect(await person()).toBe(true);
  });

  it('the keypad knows when a pincode is wanted', async () => {
    await later();
    await step('ring');
    await step('answer');
    await say('my address is wrong');
    await say('12 Palm Street');
    expect((await view()).asksPincode).toBe(false);
    await say('near City Library');
    expect((await view()).asksPincode).toBe(true);
    expect(await say('400021')).toContain('400021');
  });

  it.each(LANGUAGES)('the agent understands "talk to a person" of key 0 in %s', (language) => {
    expect(understand(CALL_WORDS[language].askPerson, { asked: null, language }, '2026-12-29').intents).toEqual(['human']);
  });
});

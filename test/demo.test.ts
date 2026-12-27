import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Context } from '../src/context';
import type { Db } from '../src/db/db';
import { startConversation } from '../src/agent/service';
import { type DemoView, readDemo, startDemo, startSimulation, stepDemo } from '../src/demo';
import { allow, minutesUntilNextWindow } from '../src/limits';
import { lookupNdr } from '../src/ndr/import';
import { type World, newWorld, testDatabase } from './helpers';

let database: Awaited<ReturnType<typeof testDatabase>>;
let db: Db;
let w: World;
let ctx: Context;

beforeAll(async () => {
  database = await testDatabase();
  db = await database.open();
});
afterAll(() => database.close());
beforeEach(async () => {
  await db.query(`update action_counts set name = name || '-old-' || gen_random_uuid()`);
  w = await newWorld(db);
  ctx = w.instance();
  ctx.config.tms.apiKey = w.tenant.apiKey;
  ctx.config.cronSecret = 'a-long-test-secret';
});

const request = (body: unknown, headers: Record<string, string> = {}) => new Request('http://app.test/', { method: 'POST', body: JSON.stringify(body), headers });
const WISH = { reason: 'ADDRESS_ISSUE', language: 'hinglish' };
const newDemo = async (): Promise<string> => (await (await startDemo(ctx, request(WISH))).json()).conversation_id;
const view = async (id: string): Promise<DemoView> => (await readDemo(ctx, new Request('http://app.test/?after=0'), id)).json();
const step = (id: string, name: string) => stepDemo(ctx, request({ step: name }), id);

describe('demo', () => {
  it('creates a fresh shipment on our own account, marked as demo, in the chosen language', async () => {
    w.tms.fail('/v1/sandbox/ndr', 'error_before');
    const demo = await view(await newDemo());
    expect(demo.messages[0]!.text).toMatch(/Hum aapka|Namaste/i);
    expect(demo.shipment).toMatchObject({ status: 'NDR' });
    expect(demo.timeline.map((t) => t.text)).toContain('Delivery attempt failed');
    expect(await db.query('select source from conversations where awb = $1 and tenant_id = $2', [demo.awb, w.tenant.id])).toEqual([{ source: 'demo' }]);
  });

  it('stops at the hourly limit of the whole app, also for requests at the same moment', async () => {
    ctx.config.demosPerHour = 2;
    const answers = await Promise.all([1, 2, 3, 4].map((visitor) => startDemo(ctx, request(WISH, { 'x-forwarded-for': `10.0.0.${visitor}` }))));
    expect(answers.map((a) => a.status).sort()).toEqual([200, 200, 429, 429]);
    expect(await answers.find((a) => a.status === 429)!.json()).toEqual({ error: 'too_many_demos', retry_in_minutes: 60 }); // the test clock is at a full hour
    expect(await allow(db, 'nothing', 0, 60)).toBe(false);
  });

  it('one visitor cannot use up the demos of everybody', async () => {
    Object.assign(ctx.config.rateLimit, { max: 1_000 }); // only the demo limits are tested here
    w.tms.limit.max = 1_000;
    const start = (ip: string) => startDemo(ctx, request(WISH, { 'x-forwarded-for': ip }));
    for (let i = 0; i < 25; i++) expect((await start('10.0.0.1')).status).toBe(200);
    const refused = await start('10.0.0.1');
    expect([refused.status, (await refused.json()).error]).toEqual([429, 'too_many_demos_by_you']);
    expect((await start('10.0.0.2')).status).toBe(200);
  });

  it('says in how many minutes the hour is over', () => {
    const at = (time: string) => minutesUntilNextWindow(new Date(`2026-12-29T${time}Z`), 3600);
    expect([at('05:00:00'), at('05:42:30'), at('05:59:59')]).toEqual([60, 18, 1]);
  });

  it('refuses unknown input', async () => {
    expect((await startDemo(ctx, request({ reason: 'X', language: 'en' }))).status).toBe(400);
  });

  it('skipping time sends one reminder and then calls a person, even with double clicks', async () => {
    const id = await newDemo();
    expect((await view(id)).canSkip).toBe('reminder');
    await Promise.all([step(id, 'reminder'), step(id, 'reminder')]);
    const reminded = await view(id);
    expect(reminded.messages).toHaveLength(2);
    expect(reminded.canSkip).toBe('handover');
    await step(id, 'handover');
    const last = await view(id);
    expect(last.canSkip).toBeNull();
    expect(last.messages).toHaveLength(2);
    expect(last.timeline).toContainEqual(expect.objectContaining({ text: 'Needs a person', detail: 'No reply after the reminder' }));
  });

  it('never opens or moves a conversation that is not a demo', async () => {
    const awb = w.tms.add('NOTDEMO1');
    const { conversationId: id } = await startConversation(ctx, w.tenant, (await lookupNdr(ctx, w.tenant, awb))!);
    expect((await readDemo(ctx, new Request('http://app.test/'), id)).status).toBe(404);
    expect((await step(id, 'reminder')).status).toBe(404);
  });
});

describe('simulation', () => {
  const wish = { ...WISH, ref: 'batch-1-01', name: 'Invented Person' };
  it('needs the secret', async () => {
    expect((await startSimulation(ctx, request(wish))).status).toBe(401);
    expect((await startSimulation(ctx, request(wish, { authorization: 'Bearer wrong' }))).status).toBe(401);
  });
  it('returns the same conversation when it is run again', async () => {
    const run = async () => (await startSimulation(ctx, request(wish, { authorization: 'Bearer a-long-test-secret' }))).json();
    const [first, second] = await Promise.all([run(), run()]);
    expect(first.conversation_id).toBe(second.conversation_id);
    expect(await db.query('select source from conversations where source_ref = $1', [wish.ref])).toEqual([{ source: 'simulated' }]);
  });
});

import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Db } from '../src/db/db';
import { migrate } from '../src/db/migrate';
import { runTick, startTick } from '../src/jobs/tick';
import { continueSweep, lookupNdr } from '../src/ndr/import';
import { awbFromWebhook } from '../src/ndr/webhook';
import { checkPincode } from '../src/rules/pincode';
import { createTmsClient } from '../src/tms/client';
import { performDecision } from '../src/writeback/service';
import { type World, never, newWorld, sleep, testDatabase } from './helpers';

let database: Awaited<ReturnType<typeof testDatabase>>;
let db: Db;
let db2: Db;
let w: World;

beforeAll(async () => {
  database = await testDatabase();
  db = await database.open();
  db2 = await database.open();
});
afterAll(() => database.close());
beforeEach(async () => {
  w = await newWorld(db);
  await db.query('update tenants set poll_enabled = (id = $1)', [w.tenant.id]); // ticks see only this test's tenant
});

const saved = async () => (await db.query('select awb from ndrs where tenant_id = $1', [w.tenant.id])).map((r) => r.awb as string);
const pagesRead = () => w.tms.requests.map((r) => Number(new URLSearchParams(r.path.split('?')[1]).get('page')));
const soon = () => Date.now() + 5_000;

describe('sweep', () => {
  it('reads every page, and a second run changes nothing', async () => {
    for (let i = 0; i < 120; i++) w.tms.add(`P${i}`);
    expect(await continueSweep(w.instance(), w.tenant, soon())).toBe(true);
    expect(pagesRead()).toEqual([1, 2, 3]);
    expect(new Set(await saved()).size).toBe(120);
    await continueSweep(w.instance(), w.tenant, soon());
    expect(await saved()).toHaveLength(120);
    const [events] = await db.query(`select count(*)::int as n from events where tenant_id = $1 and type = 'ndr_imported'`, [w.tenant.id]);
    expect(events!.n).toBe(120);
  });

  it('resumes from its saved page after an interruption, on another instance', async () => {
    for (let i = 0; i < 120; i++) w.tms.add(`P${i}`);
    const cutOff = w.instance({ fetch: async (url, init) => (String(url).endsWith('page=2') ? Promise.reject(new TypeError('down')) : w.tms.fetch(url, init)) });
    expect(await continueSweep(cutOff, w.tenant, Date.now() + 300)).toBe(false);
    expect(await saved()).toHaveLength(50);

    await db.query('delete from tms_requests where tenant_id = $1', [w.tenant.id]); // a minute has passed
    w.tms.requests = [];
    expect(await continueSweep(w.instance({ db: db2 }), w.tenant, soon())).toBe(true);
    expect(pagesRead()).toEqual([2, 3]);
    expect(await saved()).toHaveLength(120);
  });

  it('one unreadable row does not block the rest, and is logged without its values', async () => {
    for (let i = 0; i < 3; i++) w.tms.add(`P${i}`);
    w.tms.shipments.get('P1')!.reason_code = 9876501234 as any;
    expect(await continueSweep(w.instance(), w.tenant, soon())).toBe(true);
    expect((await saved()).sort()).toEqual(['P0', 'P2']);
    expect(w.logs.join()).toContain('"reason":"reason_code"');
    expect(w.logs.join()).not.toContain('98765');
  });

  it('an answer in an unknown format stops the sweep at once instead of retrying until time runs out', async () => {
    let calls = 0;
    const odd = w.instance({ fetch: async () => (calls++, Response.json({ rows: [] })) });
    expect(await continueSweep(odd, w.tenant, soon())).toBe(false);
    expect(calls).toBe(1);
    expect(w.logs.join()).toContain('tms answer not readable');
  });

  it('a row skipped because pages shifted is found by the next sweep', async () => {
    for (let i = 0; i < 60; i++) w.tms.add(`P${i}`);
    const shifting = w.instance({
      fetch: async (url, init) => {
        const answer = await w.tms.fetch(url, init);
        if (String(url).endsWith('page=1')) w.tms.shipments.get('P0')!.closed = true; // P50 moves to page 1
        return answer;
      },
    });
    await continueSweep(shifting, w.tenant, soon());
    expect(await saved()).not.toContain('P50');
    await continueSweep(w.instance(), w.tenant, soon());
    expect(await saved()).toContain('P50');
  });
});

describe('tick', () => {
  it('settles writes first, then sweeps, and starts no conversation', async () => {
    w.tms.add('T1');
    void performDecision(w.instance({ fetch: never }), w.tenant, { awb: 'T1', decision: { action: 'reattempt', date: '2026-12-30', slot: 'morning' } });
    await sleep(150);
    await db.query(`update leases set expires_at = clock_timestamp() - interval '1 second'`);

    const ctx = w.instance();
    await runTick(ctx, (await startTick(ctx))!);
    expect(w.tms.count('T1', 'REATTEMPT_SCHEDULED')).toBe(1);
    expect(w.tms.requests.map((r) => r.path.split('?')[0])).toEqual(['/v1/shipments/T1', '/v1/shipments/T1/reattempt', '/v1/ndr']);
    expect(await db.query('select 1 from conversations where tenant_id = $1', [w.tenant.id])).toHaveLength(0);
  });

  it('overlapping ticks do the work once', async () => {
    for (let i = 0; i < 60; i++) w.tms.add(`O${i}`);
    const instances = [w.instance(), w.instance({ db: db2 }), w.instance()];
    const owners = await Promise.all(instances.map((ctx) => startTick(ctx)));
    expect(owners.filter(Boolean)).toHaveLength(1);
    await Promise.all(owners.map((owner, i) => owner && runTick(instances[i]!, owner)));
    expect(pagesRead()).toEqual([1, 2]);

    const again = await startTick(instances[0]!); // the lease was given back
    expect(again).not.toBeNull();
    await runTick(instances[0]!, again!);
  });

  it('a failing step does not stop the others', async () => {
    w.tms.add('F1');
    const broken: Db = { ...db, query: (sql, params) => (sql.includes('from tms_writes') ? Promise.reject(new Error('boom')) : db.query(sql, params)) };
    const ctx = w.instance({ db: broken });
    await runTick(ctx, (await startTick(ctx))!);
    expect(await saved()).toEqual(['F1']);
    expect(w.logs.join()).toContain('tick step failed');
  });
});

describe('webhook and lookups', () => {
  it('uses only the AWB from the body and saves what the TMS says', async () => {
    w.tms.add('WEBHOOK1', 'ADDRESS_ISSUE');
    const awb = awbFromWebhook({ event: 'ndr.created', data: { awb: 'WEBHOOK1', reason_code: 'CUSTOMER_REFUSED', status: 'closed' } });
    expect(awb).toBe('WEBHOOK1');
    await lookupNdr(w.instance(), w.tenant, awb!);
    expect((await db.query('select reason_code, status from ndrs where tenant_id = $1', [w.tenant.id]))[0]).toEqual({ reason_code: 'ADDRESS_ISSUE', status: 'open' });
  });

  it.each([null, {}, 'text', { awb: 5 }, { awb: "x' or 1=1 --" }])('ignores a webhook body without a usable AWB', (body) => expect(awbFromWebhook(body)).toBeNull());

  it('returns null for an unknown shipment', async () => expect(await lookupNdr(w.instance(), w.tenant, 'NOPE')).toBeNull());

  it('a pincode must have six digits and be serviceable', async () => {
    const client = createTmsClient(w.instance(), w.tenant);
    expect(await checkPincode(client, '400021')).toEqual({ ok: true });
    expect(await checkPincode(client, '999999')).toEqual({ ok: false, problem: 'NOT_SERVICEABLE' }); // the TMS calls it "valid"
    w.tms.requests = [];
    expect(await checkPincode(client, '40002')).toEqual({ ok: false, problem: 'NOT_SIX_DIGITS' });
    expect(w.tms.requests).toHaveLength(0);
  });

  it('migrations can run again', async () => expect(await migrate(db2)).toEqual([]));
});

it('vercel.json: every cron runs once a day and has a path of its own, because Vercel keeps only one cron per path', async () => {
  const { crons } = JSON.parse((await import('node:fs')).readFileSync('vercel.json', 'utf8')) as { crons: { path: string; schedule: string }[] };
  expect(new Set(crons.map((c) => c.path)).size).toBe(crons.length);
  for (const { path, schedule } of crons) {
    expect(path).toMatch(/^\/api\/jobs\/tick\?utc=\d{4}$/);
    expect(schedule).toMatch(/^\d+ \d+ \* \* \*$/); // more often than daily would fail the deployment on the free plan
  }
});

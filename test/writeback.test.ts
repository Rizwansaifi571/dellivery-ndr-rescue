import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Context } from '../src/context';
import type { Db } from '../src/db/db';
import { saveNdrs, lookupNdr } from '../src/ndr/import';
import { getTenant } from '../src/tenants';
import type { Decision } from '../src/writeback/decision';
import { performDecision, settleAll, settleShipment } from '../src/writeback/service';
import type { Fault } from './fake-tms';
import { type World, never, newWorld, sleep, testDatabase } from './helpers';

const A: Decision = { action: 'reattempt', date: '2026-12-30', slot: 'morning' };
const B: Decision = { action: 'reattempt', date: '2026-12-31', slot: 'evening' };
const BOOKED = 'REATTEMPT_SCHEDULED';

let database: Awaited<ReturnType<typeof testDatabase>>;
let db: Db;
let db2: Db;
let w: World;
let ctx: Context;
let awb: string;
let testNumber = 0;

beforeAll(async () => {
  database = await testDatabase();
  db = await database.open();
  db2 = await database.open();
});
afterAll(() => database.close());
beforeEach(async () => {
  w = await newWorld(db);
  ctx = w.instance();
  awb = w.tms.add(`AWB${++testNumber}`);
});

const perform = (decision: Decision, on = ctx) => performDecision(on, w.tenant, { awb, decision });
const writes = () => db.query('select * from tms_writes where tenant_id = $1 order by seq', [w.tenant.id]);
const eventTypes = async () =>
  (await db.query(`select type from events where tenant_id = $1 and source = 'app' order by id`, [w.tenant.id])).map((e) => e.type);
/** As if enough time had passed for a dead worker's lease to run out. */
const expireLeases = () => db.query(`update leases set expires_at = clock_timestamp() - interval '1 second'`);
const nextTick = (on = ctx) => settleAll(on, (id) => getTenant(on, id), Date.now() + 5_000);
const withDeadline = (deadlineMs: number) => w.instance({ config: { ...ctx.config, tms: { ...ctx.config.tms, deadlineMs } } });

describe('a normal write', () => {
  it('sends once, needs no extra read, and records each step', async () => {
    expect(await perform(A)).toEqual({ status: 'confirmed', alreadyDone: false });
    expect(w.tms.count(awb, BOOKED)).toBe(1);
    expect(w.tms.requests).toHaveLength(1);
    expect(await eventTypes()).toEqual(['decision_saved', 'write_sent', 'write_confirmed']);
  });

  it.each<[string, Decision, string]>([
    ['address', { action: 'address', line1: ' 5  Test Road ', landmark: 'Test ATM', pincode: '400021' }, 'ADDRESS_UPDATED'],
    ['address without a landmark', { action: 'address', line1: '5 Test Road', landmark: null, pincode: '400021' }, 'ADDRESS_UPDATED'],
    ['prepaid', { action: 'prepaid' }, 'PAYMENT_LINK_SENT'],
    ['rto', { action: 'rto', reason: 'not ordered' }, 'RTO_CONFIRMED'],
    ['opt-out', { action: 'opt_out' }, 'CUSTOMER_OPTED_OUT'],
  ])('%s is written once, also after a lost response and a second yes', async (_name, decision, event) => {
    w.tms.fail('POST', 'lost_response');
    expect(await perform(decision)).toEqual({ status: 'confirmed', alreadyDone: false });
    expect(await perform(decision)).toEqual({ status: 'confirmed', alreadyDone: true });
    expect(w.tms.count(awb, event)).toBe(1);
  });

  it('returns the TMS code when a value is refused', async () => {
    expect(await perform({ action: 'address', line1: '5 Test Road', landmark: null, pincode: '999999' })).toEqual({ status: 'rejected', code: 'NOT_SERVICEABLE' });
    expect((await writes())[0]).toMatchObject({ status: 'rejected', last_error: 'NOT_SERVICEABLE' });
  });

  it('never sends a slot that has passed, although the TMS would accept it', async () => {
    expect(await perform({ action: 'reattempt', date: '2026-12-29', slot: 'morning' })).toEqual({ status: 'rejected', code: 'SLOT_PASSED' });
    expect(w.tms.requests).toHaveLength(0);
  });
});

describe('unclear answers give exactly one booking', () => {
  it.each<[string, Fault[]]>([
    ['response lost, key remembered', ['lost_response']],
    ['response lost, key NOT remembered', ['lost_response_key_forgotten']],
    ['500 after applying', ['error_after']],
    ['500 before applying', ['error_before']],
    ['answer slower than our timeout', ['slow']],
    ['three failures in a row', ['error_before', 'error_before', 'lost_response_key_forgotten']],
    ['429 with Retry-After', ['rate_limited']],
  ])('%s', async (_name, faults) => {
    w.tms.fail('POST', ...faults);
    expect(await perform(A)).toMatchObject({ status: 'confirmed' });
    expect(w.tms.count(awb, BOOKED)).toBe(1);
    const keys = new Set(w.tms.requests.filter((r) => r.method === 'POST').map((r) => r.key));
    expect(keys.size).toBe(1); // every retry used the same key
  });

  it('still gives one booking when the check after a lost response fails too', async () => {
    w.tms.fail('POST', 'lost_response_key_forgotten');
    w.tms.fail('GET', 'error_before', 'error_before');
    expect(await perform(A)).toMatchObject({ status: 'confirmed' });
    expect(w.tms.count(awb, BOOKED)).toBe(1);
  });

  it('never re-sends while it cannot look: the write stays unknown and a later tick settles it', async () => {
    w.tms.fail('POST', 'lost_response_key_forgotten');
    w.tms.fail('GET', ...Array<Fault>(200).fill('error_before'));
    expect(await perform(A, withDeadline(400))).toEqual({ status: 'unknown' });
    expect(w.tms.countRequests('POST')).toBe(1);

    w.tms.recover();
    await db.query('delete from tms_requests where tenant_id = $1', [w.tenant.id]); // a minute has passed
    expect(await nextTick()).toBe(1);
    expect((await writes())[0]!.status).toBe('confirmed');
    expect(w.tms.count(awb, BOOKED)).toBe(1);
  });
});

describe('decisions that repeat or change', () => {
  it('A -> B -> A ends on A', async () => {
    for (const decision of [A, B, A]) expect(await perform(decision)).toEqual({ status: 'confirmed', alreadyDone: false });
    expect(w.tms.shipments.get(awb)!.next_attempt).toEqual({ date: '2026-12-30', slot: 'morning' });
    expect(new Set((await writes()).map((r) => r.idempotency_key)).size).toBe(3);
  });

  it('two instances confirming the same thing at once make one booking', async () => {
    // A TMS that takes a moment, so the workers really overlap.
    const slowFetch: typeof fetch = async (...args) => (await sleep(60), w.tms.fetch(...args));
    const [one, two] = [w.instance({ fetch: slowFetch }), w.instance({ fetch: slowFetch, db: db2 })];
    const results = await Promise.all([perform(A, one), perform(A, two), perform(A, one), perform(A, two)]);
    expect(results.every((r) => r.status === 'confirmed')).toBe(true);
    expect(w.tms.count(awb, BOOKED)).toBe(1);
    // One request in total: the others waited for the lease. Without it they would send or read too.
    expect(w.tms.requests).toHaveLength(1);
  });

  it('settles an old unclear write before the newer choice, so the newer one wins', async () => {
    w.tms.fail('POST', 'error_before');
    w.tms.fail('GET', ...Array<Fault>(200).fill('error_before'));
    expect(await perform(A, withDeadline(400))).toEqual({ status: 'unknown' });
    w.tms.recover();
    await db.query('delete from tms_requests where tenant_id = $1', [w.tenant.id]);

    expect(await perform(B)).toMatchObject({ status: 'confirmed' });
    await nextTick();
    expect((await writes()).map((r) => r.status)).toEqual(['confirmed', 'confirmed']);
    expect(w.tms.shipments.get(awb)!.next_attempt).toEqual({ date: '2026-12-31', slot: 'evening' });
  });
});

describe('crashes', () => {
  /** An instance that stops for ever at some point, the way a killed function does. */
  const crashes = {
    'after saving the row, before sending': () => {
      const dying: Db = { ...db, query: (sql, params) => (sql.includes('insert into leases') ? never() : db.query(sql, params)) };
      return w.instance({ db: dying });
    },
    'just before the request leaves': () => w.instance({ fetch: never }),
    'after the TMS applied the write': () => w.instance({ fetch: async (...args) => (await w.tms.fetch(...args), never()) }),
    'after the TMS applied it and forgot the key': () => {
      w.tms.fail('POST', 'lost_response_key_forgotten');
      return w.instance({ fetch: async (...args) => (await w.tms.fetch(...args).catch(() => {}), never()) });
    },
  };

  it.each(Object.entries(crashes))('%s: the next tick finishes it with exactly one booking', async (_name, dyingInstance) => {
    void perform(A, dyingInstance());
    await sleep(150);
    expect((await writes()).map((r) => r.status)).toEqual(['pending']);

    await expireLeases();
    expect(await nextTick(w.instance({ db: db2 }))).toBe(1);
    expect((await writes()).map((r) => r.status)).toEqual(['confirmed']);
    expect(w.tms.count(awb, BOOKED)).toBe(1);
  });

  it('a new customer message also settles it, without the scheduler', async () => {
    void perform(A, crashes['after the TMS applied the write']());
    await sleep(150);
    expect(await settleShipment(ctx, w.tenant, awb)).toBe(false); // the dead worker's lease still protects the shipment
    await expireLeases();
    expect(await settleShipment(ctx, w.tenant, awb)).toBe(true);
    expect(w.tms.count(awb, BOOKED)).toBe(1);
  });

  it('a rejection found by the background job asks for a person', async () => {
    const ndr = (await lookupNdr(ctx, w.tenant, awb))!;
    const conversationId = crypto.randomUUID();
    await db.query('insert into conversations (id, tenant_id, awb, ndr_id) values ($1, $2, $3, $4)', [conversationId, w.tenant.id, awb, ndr.ndr_id]);
    void performDecision(w.instance({ fetch: never }), w.tenant, { awb, conversationId, decision: A });
    await sleep(150);
    await expireLeases();
    w.clock.now = new Date('2027-01-05T05:00:00Z'); // days later, the slot is long gone
    await nextTick();
    expect((await writes())[0]).toMatchObject({ status: 'rejected', last_error: 'PAST_DATE' });
    expect((await db.query('select needs_human from conversations where id = $1', [conversationId]))[0]!.needs_human).toBe(true);
    expect(w.tms.count(awb, BOOKED)).toBe(0);
  });
});

describe('opt-out', () => {
  it('blocks every later write without calling the TMS', async () => {
    await perform({ action: 'opt_out' });
    const before = w.tms.requests.length;
    for (const decision of [A, { action: 'prepaid' }, { action: 'rto', reason: 'x' }] as Decision[]) expect(await perform(decision)).toEqual({ status: 'blocked' });
    expect(w.tms.requests).toHaveLength(before);
    expect(w.tms.count(awb, BOOKED)).toBe(0);
  });

  it('holds even when the TMS is down', async () => {
    w.tms.fail('', ...Array<Fault>(200).fill('error_before'));
    expect(await perform({ action: 'opt_out' }, withDeadline(300))).toEqual({ status: 'unknown' });
    expect(await perform(A)).toEqual({ status: 'blocked' });
  });
});

describe('storage', () => {
  it('a page read before we closed an NDR cannot reopen it', async () => {
    const stale = (await lookupNdr(ctx, w.tenant, awb))!;
    const readAt = w.clock.now;
    w.clock.now = new Date(readAt.getTime() + 1_000);
    await perform(A);
    await saveNdrs(ctx, w.tenant.id, [stale], readAt);
    expect((await db.query('select status from ndrs where tenant_id = $1', [w.tenant.id]))[0]!.status).toBe('closed');
  });

  it('the timeline cannot be edited and the TMS key is not stored in the clear', async () => {
    await perform(A);
    await expect(db.query('update events set type = $1 where tenant_id = $2', ['x', w.tenant.id])).rejects.toThrow('append-only');
    const [row] = await db.query('select * from tenants where id = $1', [w.tenant.id]);
    expect(JSON.stringify(row)).not.toContain(w.tenant.apiKey);
    expect((await getTenant(ctx, w.tenant.id)).apiKey).toBe(w.tenant.apiKey);
  });

  it('logs contain no key, phone, name or address', async () => {
    w.tms.fail('POST', 'lost_response', 'error_before');
    await lookupNdr(ctx, w.tenant, awb);
    await perform({ action: 'address', line1: '5 Secret Street', landmark: 'Hidden Temple', pincode: '400021' });
    await perform({ action: 'address', line1: '5 Secret Street', landmark: 'Hidden Temple', pincode: '999999' });
    await perform(A);
    ctx.log.error('failed for 9876501234 with Bearer abc', { customer: { name: 'Zubeida' }, note: '77 Imaginary Lane', reason: 'call +91 98765 01234' });
    const all = w.logs.join('\n');
    expect(w.logs.length).toBeGreaterThan(8);
    for (const secret of [w.tenant.apiKey, '98765', 'Zubeida', 'Imaginary', 'Secret Street', 'Hidden Temple', '400021', 'Bearer abc']) expect(all).not.toContain(secret);
  });
});

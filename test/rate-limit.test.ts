import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest';
import type { Db } from '../src/db/db';
import { createTmsClient } from '../src/tms/client';
import { type World, newWorld, sleep, testConfig, testDatabase } from './helpers';

// The same rules with a 2-second window instead of 60, so the test does not take minutes.
const WINDOW = 2_000;
let database: Awaited<ReturnType<typeof testDatabase>>;
let db: Db;
let db2: Db;
let w: World;

beforeAll(async () => {
  database = await testDatabase();
  db = await database.open();
  db2 = await database.open();
  // The limiter forgets old requests. This keeps a copy of every one, with the exact time it was counted.
  await db.exec(`create table reserved (tenant_id int, sent_at timestamptz);
    create function copy_request() returns trigger language plpgsql as $$ begin insert into reserved values (new.tenant_id, new.sent_at); return new; end $$;
    create trigger copy_request after insert on tms_requests for each row execute function copy_request();`);
});
afterAll(() => database.close());
beforeEach(async () => {
  w = await newWorld(db);
  w.tms.limit.windowMs = WINDOW;
  w.tms.add('AWB');
});

function client(database: Db) {
  const config = testConfig();
  Object.assign(config.rateLimit, { windowMs: WINDOW });
  Object.assign(config.tms, { deadlineMs: 15_000 });
  return createTmsClient(w.instance({ db: database, config }), w.tenant);
}

/** The highest number of requests counted in any window. */
async function busiestWindow(): Promise<number> {
  const [row] = await db.query(
    `select max(n)::int as max from (select count(*) over (order by sent_at range between $2::interval preceding and current row) as n
       from reserved where tenant_id = $1) t`,
    [w.tenant.id, `${WINDOW - 1} milliseconds`],
  );
  return row!.max;
}

it('two instances together never exceed 25 per window, and allow a burst', async () => {
  const started = Date.now();
  const [one, two] = [client(db), client(db2)];
  await Promise.all(Array.from({ length: 60 }, (_, i) => (i % 2 ? one : two).getShipment('AWB')));
  expect(await busiestWindow()).toBe(25); // a full burst, but not one more
  expect(Date.now() - started).toBeGreaterThan(WINDOW * 2); // 60 requests need three windows
  expect(w.tms.requests).toHaveLength(60); // the TMS never answered 429
});

it('live chat goes before polling, which stops at 15 per window', async () => {
  const [poller, chat] = [client(db), client(db2)];
  const polling = Promise.all(Array.from({ length: 20 }, () => poller.getShipment('AWB', { priority: 'polling' })));
  await sleep(WINDOW / 4);
  expect(w.tms.requests).toHaveLength(15);

  const started = Date.now();
  await Promise.all(Array.from({ length: 10 }, () => chat.getShipment('AWB')));
  expect(Date.now() - started).toBeLessThan(WINDOW / 2); // did not wait for the poller
  expect(w.tms.requests).toHaveLength(25);
  await polling;
  expect(await busiestWindow()).toBe(25);
});

it('a 429 pauses every instance for Retry-After', async () => {
  w.tms.fail('GET', 'rate_limited');
  const first = client(db).getShipment('AWB');
  await sleep(200);
  const second = client(db2).getShipment('AWB');
  await Promise.all([first, second]);
  const [refused, ...later] = w.tms.requests.map((r) => r.at);
  expect(later).toHaveLength(2);
  for (const at of later) expect(at - refused!).toBeGreaterThanOrEqual(990);
});

it('reads retry a 500 but not a clear refusal', async () => {
  w.tms.fail('GET', 'error_before', 'slow');
  expect((await client(db).getShipment('AWB')).awb).toBe('AWB');
  expect(w.tms.requests).toHaveLength(3);
  await expect(client(db).getShipment('UNKNOWN')).rejects.toMatchObject({ code: 'NOT_FOUND' });
  expect(w.tms.requests).toHaveLength(4);
});

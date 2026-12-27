import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest';
import { maskForLlm } from '../src/agent/llm/mask';
import { receiveMessage, startConversation } from '../src/agent/service';
import type { Context } from '../src/context';
import type { Db } from '../src/db/db';
import { shipmentTimeline } from '../src/console/timeline';
import { lookupNdr } from '../src/ndr/import';
import { FAKE_CUSTOMER } from './fake-tms';
import { type World, newWorld, testDatabase } from './helpers';

let database: Awaited<ReturnType<typeof testDatabase>>;
let db: Db;
let w: World;
let ctx: Context;
let calls: { url: string; body: string }[];
let respond: (url: string) => Response | Promise<Response>;

beforeAll(async () => {
  database = await testDatabase();
  db = await database.open();
});
afterAll(() => database.close());
beforeEach(async () => {
  w = await newWorld(db);
  await db.query('delete from llm_calls');
  await db.query('delete from llm_pauses');
  calls = [];
  const base = w.instance();
  const llm = { ...base.config.llm, timeoutMs: 100, gemini: { key: 'g-key', model: 'gemini-test' }, groq: { key: 'q-key', model: 'groq-test' } };
  ctx = w.instance({
    config: { ...base.config, llm },
    fetch: (async (input: string, init: RequestInit) => {
      if (!String(input).match(/googleapis|groq/)) return w.tms.fetch(input, init);
      calls.push({ url: String(input), body: String(init.body) });
      return respond(String(input));
    }) as typeof fetch,
  });
});

const gemini = (answer: unknown) => Response.json({ steps: [{ type: 'model_output', content: [{ type: 'text', text: JSON.stringify(answer) }] }], usage: { total_input_tokens: 90, total_output_tokens: 12 } });
const groq = (answer: unknown) => Response.json({ choices: [{ message: { content: JSON.stringify(answer) } }], usage: { prompt_tokens: 80, completion_tokens: 10 } });
const UNKNOWN = 'zorp the blick at gloaming';
async function chat(...texts: string[]) {
  const awb = w.tms.add(`LLM${crypto.randomUUID().slice(0, 6)}`);
  const { conversationId } = await startConversation(ctx, w.tenant, (await lookupNdr(ctx, w.tenant, awb))!);
  const answers = [];
  for (const t of texts) answers.push((await receiveMessage(ctx, conversationId, t))!.map((m) => m.text).join('\n'));
  return { awb, answers };
}
const saved = () => db.query('select provider, model, input_tokens, output_tokens, ok, error from llm_calls order by id');

it('is not asked when the rules understand', async () => {
  await chat('tomorrow evening', 'yes');
  expect(calls).toHaveLength(0);
});

it('its answer still needs the customer\'s yes', async () => {
  respond = () => gemini({ intent: 'reschedule', days_from_today: 1, slot: 'evening' });
  const { awb, answers } = await chat(UNKNOWN);
  expect(answers[0]).toMatch(/tomorrow.*evening.*YES/);
  expect(w.tms.shipments.get(awb)!.timeline).toHaveLength(1);
  expect(await saved()).toEqual([{ provider: 'gemini', model: 'gemini-test', input_tokens: 90, output_tokens: 12, ok: true, error: null }]);
});

it.each([['yes'], ['opt_out'], ['confirm']])('an invented intent "%s" is thrown away', async (intent) => {
  respond = (url) => (url.includes('groq') ? groq : gemini)({ intent, days_from_today: null, slot: null });
  const { awb } = await chat('tomorrow evening', UNKNOWN);
  expect(w.tms.shipments.get(awb)!.timeline).toHaveLength(1);
  expect((await saved()).map((c) => c.error)).toEqual(['BAD_JSON', 'BAD_JSON']);
});

it('goes to the next provider after a quota error and then skips the first one', async () => {
  respond = (url) => (url.includes('googleapis') ? new Response('{}', { status: 429 }) : groq({ intent: 'pay_online', days_from_today: null, slot: null }));
  expect((await chat(UNKNOWN)).answers[0]).toMatch(/online payment/);
  await chat(UNKNOWN);
  expect(calls.filter((c) => c.url.includes('googleapis'))).toHaveLength(1);
  expect(calls.filter((c) => c.url.includes('groq'))).toHaveLength(2);
});

it('a slow provider is given up and the agent asks again by itself', async () => {
  respond = () => new Promise(() => {});
  ctx.fetch = ((original) => (input: string, init: RequestInit) =>
    String(input).match(/googleapis|groq/) ? new Promise((_, reject) => init.signal!.addEventListener('abort', () => reject(init.signal!.reason))) : original(input, init))(ctx.fetch) as typeof fetch;
  expect((await chat(UNKNOWN)).answers[0]).toMatch(/did not understand/);
  expect((await saved()).map((c) => c.error)).toEqual(['TimeoutError', 'TimeoutError']);
});

it('is never asked about an address', async () => {
  respond = () => gemini({ intent: 'unclear', days_from_today: null, slot: null });
  await chat('wrong address', 'zorp blick');
  await chat('blick flat zorp');
  await chat('zorp 400021 blick');
  await chat('zorp 98765 01234 blick'); // nor about anything with a long number
  expect(calls).toHaveLength(0);
});

it('gets no personal data', async () => {
  respond = () => gemini({ intent: 'unclear', days_from_today: null, slot: null });
  await chat(`${UNKNOWN} Zubeida Testwala z@example.com`);
  expect(calls[0]!.body).toContain('zorp');
  for (const secret of [...FAKE_CUSTOMER.name.split(' '), 'example.com']) expect(calls[0]!.body).not.toContain(secret);
});

it('masks other names that can be recognised, but keeps ordinary words', () => {
  const mask = (text: string) => maskForLlm(text, { name: 'Zubeida Testwala' }, { line1: '77 Imaginary Lane', landmark: null, city: 'Pune' });
  expect(mask('Suresh will take it on Friday')).toBe('[name] will take it on Friday');
  expect(mask('my brother suresh is there, not me')).toBe('my brother [name] is there, not me');
  expect(mask('my brother will take it')).toBe('my brother will take it');
  expect(mask('ask Ramesh about it')).toBe('ask [name] about it');
  expect(mask('ramesh ji ko pata hai')).toBe('[name] ji ko pata hai');
  expect(mask('मेरे भाई सुरेश से पूछो')).toBe('मेरे भाई [name] से पूछो');
  expect(mask('I am in Pune and then Chennai')).toBe('I am in [city] and then [city]');
  expect(mask('Office se Thursday ko aaunga')).toContain('Thursday');
});

it('a note for the delivery person is not sent, because it often names somebody', async () => {
  respond = () => gemini({ intent: 'unclear', days_from_today: null, slot: null });
  await chat('leave it with my neighbour ramesh');
  expect(calls).toHaveLength(0);
});

it('is also asked before a person is called for a second unclear message', async () => {
  let i = 0;
  respond = () => gemini(i++ ? { intent: 'reschedule', days_from_today: 2, slot: 'morning' } : { intent: 'unclear', days_from_today: null, slot: null });
  const { answers } = await chat(UNKNOWN, UNKNOWN);
  expect(answers[1]).toMatch(/day after tomorrow.*morning.*YES/);
});

it('"already received" goes to a person, and the timeline shows what the AI did and what it cost', async () => {
  respond = () => gemini({ intent: 'already_received', days_from_today: null, slot: null });
  const { awb, answers } = await chat(UNKNOWN);
  expect(answers[0]).toMatch(/A person from our team will check/);
  expect(await shipmentTimeline(db, w.tenant.id, awb, 90)).toContainEqual(expect.objectContaining({ text: 'AI helped to read an unclear message', detail: 'Read as: Already received. Gemini, ₹0.005' }));
});

it('one chat cannot use up the free quota: after 5 readings only the rules answer', async () => {
  respond = () => gemini({ intent: 'unclear', days_from_today: null, slot: null });
  const { answers } = await chat(...Array.from({ length: 8 }, () => UNKNOWN));
  expect(calls).toHaveLength(5);
  expect(answers[7]).toMatch(/person from our team|did not understand/);
});

it('a provider that is down is skipped for a minute, so the next customer does not wait', async () => {
  respond = (url) => (url.includes('googleapis') ? new Response('{}', { status: 503 }) : groq({ intent: 'unclear', days_from_today: null, slot: null }));
  await chat(UNKNOWN);
  await chat(UNKNOWN);
  expect(calls.filter((c) => c.url.includes('googleapis'))).toHaveLength(1);
  w.clock.now = new Date(w.clock.now.getTime() + 61_000);
  await chat(UNKNOWN);
  expect(calls.filter((c) => c.url.includes('googleapis'))).toHaveLength(2);
});

it('is told the day of the week, so it does not have to count', async () => {
  respond = () => gemini({ intent: 'unclear', days_from_today: null, slot: null });
  await chat(UNKNOWN);
  expect(calls[0]!.body).toContain('0=Tuesday 29 December, 1=Wednesday 30 December');
});

it('masks names, numbers, emails and known address words', () => {
  const masked = maskForLlm('I am Ravi, zubeida at Imaginary Lane, +91 98765 01234, pin 400021, a@b.in, come 28-12 at 5', { name: 'Zubeida Testwala' }, { line1: '77 Imaginary Lane', landmark: null });
  expect(masked).toBe('I am [name], [name] at [address] [address], [number], pin [number], [email] come 28-12 at 5');
});

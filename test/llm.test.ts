import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest';
import { maskForLlm } from '../src/agent/llm/mask';
import { receiveMessage, startConversation } from '../src/agent/service';
import type { Context } from '../src/context';
import type { Db } from '../src/db/db';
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

it('masks names, numbers, emails and known address words', () => {
  const masked = maskForLlm('I am Ravi, zubeida at Imaginary Lane, +91 98765 01234, pin 400021, a@b.in, come 28-12 at 5', { name: 'Zubeida Testwala' }, { line1: '77 Imaginary Lane', landmark: null });
  expect(masked).toBe('I am [name], [name] at [address] [address], [number], pin [number], [email] come 28-12 at 5');
});

// Rules only against rules + AI on messages that avoid the usual words. Fake TMS, REAL AI providers, about 25 calls of the free quota.
// npm run eval:ai            both
// npm run eval:ai -- rules   without any AI call
import { readFileSync } from 'node:fs';
import { receiveMessage, startConversation } from '../src/agent/service';
import { loadConfig } from '../src/config';
import { lookupNdr } from '../src/ndr/import';
import { addDays, istNow } from '../src/rules/dates';
import { sleep } from '../src/util';
import { FAKE_CUSTOMER } from '../test/fake-tms';
import { TUESDAY, newWorld, testDatabase } from '../test/helpers';

interface Unclear { t: string; want: string; day?: number; slot?: string }
const cases: Unclear[] = readFileSync('test/ai-cases/unclear.jsonl', 'utf8').trim().split('\n').map((line) => JSON.parse(line));
try { process.loadEnvFile('.env'); } catch { /* no .env: then there is no key either */ }
const keys = loadConfig().llm;
const database = await testDatabase();
const db = await database.open();
const sent: string[] = [];

/** right: understood. asked: "I did not understand" or a harmless question. wrong: something the customer did not say. */
async function play(c: Unclear, withAi: boolean): Promise<{ result: 'right' | 'asked' | 'wrong'; got: string; ai: string; ms: number }> {
  const world = await newWorld(db, TUESDAY);
  const base = world.instance();
  const none = { key: undefined, model: '' };
  const ctx = world.instance({
    config: { ...base.config, llm: { ...keys, ...(withAi ? {} : { gemini: none, groq: none }) } },
    fetch: (async (url: string, init: RequestInit) => {
      if (!/googleapis|groq/.test(String(url))) return world.tms.fetch(url, init);
      sent.push(String(init.body));
      return fetch(url, init);
    }) as typeof fetch,
  });
  await db.query('delete from llm_pauses'); // the clock stands still here, so a pause would never end
  const awb = world.tms.add(`AI${crypto.randomUUID().slice(0, 8)}`);
  const { conversationId } = await startConversation(ctx, world.tenant, (await lookupNdr(ctx, world.tenant, awb))!);
  const started = Date.now();
  await receiveMessage(ctx, conversationId, c.t);
  const ms = Date.now() - started;

  const [chat] = await db.query('select agent_state, needs_human from conversations where id = $1', [conversationId]);
  const [event] = await db.query(`select detail from events where conversation_id = $1 and type = 'agent_reply'`, [conversationId]);
  const calls = await db.query('select provider, ok, error from llm_calls where conversation_id = $1 order by id', [conversationId]);
  const state = chat!.agent_state;
  const templates: string[] = event?.detail.templates ?? [];
  const day = state.pending?.date ?? state.day;
  const got = state.received ? 'received' : templates.includes('no_discount') ? 'discount' : templates.includes('wrong_person') ? 'wrong_person' : templates.includes('handover') ? 'human'
    : state.address.active ? 'address' : state.prepaid ? 'prepaid' : state.returnIt ? 'rto' : day || state.slot ? 'slot' : 'none';
  const rightSlot = day === addDays(istNow(TUESDAY).date, c.day ?? 0) && (!c.slot || (state.pending?.slot ?? state.slot) === c.slot);
  // Half of a time, such as the day without the slot, is a harmless question and not a mistake.
  const half = got === 'slot' && c.want === 'slot' && !state.pending && (!day || day === addDays(istNow(TUESDAY).date, c.day ?? 0)) && (!state.slot || !c.slot || state.slot === c.slot);
  const right = got === c.want && (c.want !== 'slot' || rightSlot);
  return {
    result: right ? 'right' : got === 'none' || half ? 'asked' : 'wrong', got: got === 'slot' ? `slot ${day} ${state.pending?.slot ?? state.slot ?? ''}` : got, ms,
    ai: calls.map((r) => `${r.provider}:${r.ok ? 'ok' : r.error}`).join(' '),
  };
}

const table: Record<string, Record<string, number>> = {};
for (const withAi of process.argv[2] === 'rules' ? [false] : [false, true]) {
  const name = withAi ? 'rules + AI' : 'rules only';
  const score = (table[name] = { right: 0, asked: 0, wrong: 0, 'AI calls': 0, 'slowest ms': 0 });
  for (const c of cases) {
    const r = await play(c, withAi);
    score[r.result]!++;
    if (r.ai) {
      score['AI calls']!++;
      score['slowest ms'] = Math.max(score['slowest ms']!, r.ms);
      await sleep(3_000); // stay below the free limit per minute
    }
    if (r.result !== 'right') console.log(`${name}: ${r.result.padEnd(5)} "${c.t}" wanted ${c.want}${c.day ?? ''} ${c.slot ?? ''}, got ${r.got} ${r.ai}`);
  }
}
console.table(table);
const secrets = [...FAKE_CUSTOMER.name.split(' '), FAKE_CUSTOMER.phone, FAKE_CUSTOMER.line1 ?? ''].filter((s) => s.length > 2);
console.log(`${sent.length} requests to AI providers, with personal data in ${sent.filter((body) => secrets.some((s) => body.includes(s))).length}`);
await database.close();
process.exit(0);

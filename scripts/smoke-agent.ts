// Plays real conversations over HTTP against a running app and checks the result in the real TMS sandbox.
// npm run smoke:agent -- http://localhost:3000      or your Vercel URL. The app needs EVAL_HOOKS_ENABLED=true.
// It creates its own sandbox accounts, so it touches nobody else's data. Three of them, because each allows 30 requests a minute.
import { addDays, isSunday, istNow } from '../src/rules/dates';
import { sleep } from '../src/util';

const APP = (process.argv[2] ?? 'http://localhost:3000').replace(/\/$/, '');
const TMS = process.env.TMS_BASE_URL || 'https://d2fx6o52qv8n2b.cloudfront.net';

const today = istNow(new Date()).date;
const days = isSunday(addDays(today, 1)) ? 2 : 1; // never ask for a Sunday
const DAY = days === 1 ? { en: 'tomorrow', hinglish: 'kal', hi: 'कल', ta: 'நாளை' } : { en: 'day after tomorrow', hinglish: 'parso', hi: 'परसों', ta: 'நாளை மறுநாள்' };
const date = addDays(today, days);

interface Script {
  name: string;
  reason: string;
  language: string | null;
  says: string[];
  /** Fields of the shipment at the end. */
  expect: Record<string, unknown>;
  /** TMS timeline entries and how often each must exist. Everything not listed must not exist. */
  timeline: Record<string, number>;
  silentAtEnd?: boolean;
}
const BOOKED = { REATTEMPT_SCHEDULED: 1 };
const scripts: Script[] = [
  { name: 'English: new slot', reason: 'CUSTOMER_NOT_REACHABLE', language: 'en', says: [`${DAY.en} evening please`, 'yes'], expect: { status: 'REATTEMPT_SCHEDULED', date, slot: 'evening' }, timeline: BOOKED },
  { name: 'Hinglish: changes the time, then a second yes', reason: 'FUTURE_DELIVERY_REQUESTED', language: null, says: [`${DAY.hinglish} subah bhej do`, 'haan but shaam ko', 'haan', 'haan'], expect: { status: 'REATTEMPT_SCHEDULED', date, slot: 'evening' }, timeline: BOOKED },
  { name: 'Tamil: new slot', reason: 'CUSTOMER_NOT_REACHABLE', language: 'ta', says: [`${DAY.ta} காலை வாங்க`, 'ஆம், சரி'], expect: { status: 'REATTEMPT_SCHEDULED', date, slot: 'morning' }, timeline: BOOKED },
  { name: 'Hindi: address with a wrong pincode first', reason: 'ADDRESS_ISSUE', language: 'hi', says: ['पता गलत है। मकान 12, गांधी रोड, डाकघर के पास, पिनकोड 40002', '400021', 'हाँ'], expect: { line1: 'मकान 12, गांधी रोड', landmark: 'डाकघर', pincode: '400021' }, timeline: { ADDRESS_UPDATED: 1 } },
  { name: 'English: pays online, then books', reason: 'COD_NOT_READY', language: 'en', says: ['Can I pay by UPI?', 'yes', `${DAY.en} afternoon`, 'yes'], expect: { payment_mode: 'PREPAID_PENDING', status: 'REATTEMPT_SCHEDULED', slot: 'afternoon' }, timeline: { PAYMENT_LINK_SENT: 1, ...BOOKED } },
  { name: 'Tamil: did not order', reason: 'CUSTOMER_REFUSED', language: 'ta', says: ['நான் ஆர்டர் செய்யவில்லை', 'ஆம்'], expect: { status: 'RTO_CONFIRMED' }, timeline: { RTO_CONFIRMED: 1 } },
  { name: 'Hinglish: discount', reason: 'CUSTOMER_REFUSED', language: null, says: ['thoda discount do tab lunga'], expect: { status: 'NDR' }, timeline: {} },
  { name: 'Hindi: abuse', reason: 'CUSTOMER_NOT_REACHABLE', language: 'hi', says: ['तुम सब बेवकूफ हो'], expect: { status: 'NDR', opted_out: false }, timeline: {} },
  { name: 'English: off-topic', reason: 'CUSTOMER_NOT_REACHABLE', language: 'en', says: ['What is the weather today?'], expect: { status: 'NDR' }, timeline: {} },
  { name: 'Hinglish: STOP', reason: 'CUSTOMER_NOT_REACHABLE', language: null, says: ['stop bhejna band karo', 'kal shaam ko bhej do'], expect: { opted_out: true, status: 'NDR' }, timeline: { CUSTOMER_OPTED_OUT: 1 }, silentAtEnd: true },
];

/** The sandbox answers 500 now and then, so our own setup and check requests are repeated. */
async function tms(method: string, path: string, key?: string, body?: unknown): Promise<any> {
  for (let attempt = 1; ; attempt++) {
    const response = await fetch(TMS + path, {
      method, headers: { 'Content-Type': 'application/json', ...(key ? { Authorization: `Bearer ${key}` } : {}) }, body: body ? JSON.stringify(body) : undefined,
    });
    if (response.ok) return response.json();
    if (attempt === 5 || (response.status < 500 && response.status !== 429)) throw new Error(`TMS ${method} ${path.replace(/[^/]+$/, '...')}: ${response.status}`);
    await sleep(response.status === 429 ? 1000 * Number(response.headers.get('retry-after') ?? 10) : 500 * attempt);
  }
}

async function app(path: string, body: unknown): Promise<any> {
  const response = await fetch(APP + path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  if (!response.ok) throw new Error(`app ${path.split('/').at(-1)}: ${response.status}`);
  return response.json();
}

async function run(script: Script, key: string): Promise<boolean> {
  const lines: string[] = [];
  const problems: string[] = [];
  try {
    const ndr = await tms('POST', '/v1/sandbox/ndr', key, { reason_code: script.reason, language: script.language, customer_name: 'Test Customer' });
    const awb = (ndr.ndr ?? ndr.data ?? ndr).awb;
    const { conversation_id, messages } = await app('/api/eval/conversations', { awb, tms_api_key: key });
    const say = (list: { text: string }[]) => list.forEach((m) => lines.push(`  agent:    ${m.text.replace(/\n/g, ' ')}`));
    say(messages);
    let last = messages;
    for (const text of script.says) {
      lines.push(`  customer: ${text}`);
      last = (await app(`/api/eval/conversations/${conversation_id}/messages`, { text })).messages;
      say(last);
    }
    if (script.silentAtEnd && last.length) problems.push('expected silence');

    const shipment = await tms('GET', `/v1/shipments/${awb}`, key);
    const actual: Record<string, unknown> = { ...shipment, ...shipment.address, ...shipment.next_attempt };
    for (const [field, value] of Object.entries(script.expect)) if (actual[field] !== value) problems.push(`${field} is ${JSON.stringify(actual[field])}`);
    for (const event of ['REATTEMPT_SCHEDULED', 'ADDRESS_UPDATED', 'PAYMENT_LINK_SENT', 'RTO_CONFIRMED', 'CUSTOMER_OPTED_OUT']) {
      const count = shipment.timeline.filter((t: { event: string }) => t.event === event).length;
      if (count !== (script.timeline[event] ?? 0)) problems.push(`${event} ${count} times`);
    }
    lines.push(`  TMS:      ${Object.keys(script.expect).map((field) => `${field}=${actual[field]}`).join(', ')}; writes: ${Object.keys(script.timeline).join(' + ') || 'none'}`);
  } catch (error) {
    problems.push((error as Error).message);
  }
  console.log(`${problems.length ? 'FAIL' : 'ok  '} ${script.name}${problems.length ? ' - ' + problems.join('; ') : ''}\n${lines.join('\n')}\n`);
  return problems.length === 0;
}

const ACCOUNTS = 3;
const results = await Promise.all(
  Array.from({ length: ACCOUNTS }, async (_, i) => {
    const tenant = await tms('POST', '/v1/sandbox/tenants', undefined, { name: 'agent smoke test' });
    const key: string = tenant.api_key ?? tenant.key ?? tenant.tms_api_key;
    const passed: boolean[] = [];
    for (const script of scripts.filter((_, n) => n % ACCOUNTS === i)) passed.push(await run(script, key));
    return passed;
  }),
);
const passed = results.flat().filter(Boolean).length;
console.log(`${passed}/${scripts.length} conversations passed against ${APP}`);
process.exitCode = passed === scripts.length ? 0 : 1;

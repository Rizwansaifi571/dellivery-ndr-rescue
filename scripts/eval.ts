// Plays the 300 sample conversations and our own cases against the real service with the fake TMS. No network, no LLM.
// npm run eval                          everything
// npm run eval -- samples|own|faults    one part, so that the parts can run side by side
import { readFileSync } from 'node:fs';
import { runDueReminders } from '../src/jobs/reminders';
import { receiveMessage } from '../src/agent/service';
import { type Expected, compareTms, loadCases, play, runCase } from '../test/agent-cases/play';
import type { Fault } from '../test/fake-tms';
import { TUESDAY, newWorld, testDatabase } from '../test/helpers';

interface Sample {
  conversation_id: string;
  reason_code: string;
  language: string;
  city: string;
  brand: string;
  customer_turns: string[];
  gold: { action: string; day_offset?: number; slot?: string; line1?: string; landmark?: string; pincode?: string; must_reject_pincode?: boolean };
}
type Score = { passed: number; total: number };
type Scores = Record<string, Score>;

const WRITES: Record<string, Expected[]> = { reattempt: ['reattempt'], address_update: ['address'], prepaid: ['prepaid'], rto: ['rto'], opt_out: ['opt_out'] };
/** For outcomes without a write: the template that must have been used. */
const REPLIES: Record<string, string> = { close_politely: 'abuse_close', redirect: 'redirect', no_promise: 'no_discount' };

const part = process.argv[2];
const runs = (name: string) => !part || part === name;

const database = await testDatabase();
const db = await database.open();

async function newInstance(now = TUESDAY) {
  const world = await newWorld(db, now);
  world.tms.limit.max = Infinity;
  const ctx = world.instance();
  ctx.config.rateLimit.max = ctx.config.rateLimit.maxPolling = 1e9;
  return { world, ctx };
}

async function playSample(sample: Sample, faults: Fault[] = []): Promise<string[]> {
  const { world, ctx } = await newInstance();
  const { gold } = sample;
  world.tms.serviceable = new Set([...samplePincodes, ...world.tms.serviceable]);
  if (faults.length) world.tms.fail('POST', ...faults);

  // The TMS has no "hinglish" value, so those customers arrive without a language.
  const language = sample.language === 'hinglish' ? null : sample.language;
  const played = await play(ctx, world, sample.reason_code, sample.customer_turns, { language, brand: sample.brand, city: sample.city });
  const want = { do: WRITES[gold.action] ?? [], day: gold.day_offset, slot: gold.slot, line1: gold.line1, landmark: gold.landmark, pincode: gold.pincode };
  const problems = compareTms(world, played, want, ctx.now());

  const templates = played.answers.flatMap((a) => a.templates);
  const reply = REPLIES[gold.action];
  if (reply && !templates.includes(reply)) problems.push(`reply: ${templates.join('+')}, expected ${reply}`);
  if (gold.action === 'close_politely' && !played.needsHuman) problems.push('not handed to a person');
  if (gold.must_reject_pincode && !templates.some((t) => t.startsWith('pincode_not'))) problems.push('wrong pincode was not refused');
    // "STOP" alone shows no language, so there is nothing to compare.
  if (sample.customer_turns.some((t) => t !== 'STOP') && played.language !== sample.language) problems.push(`language: got ${played.language}`);
  if (gold.action === 'opt_out') {
    const later = await receiveMessage(ctx, played.conversationId, 'hello?');
    if (played.answers.flatMap((a) => a.texts).length !== 1 || later!.length) problems.push('not exactly one opt-out message');
  }
  if (gold.action === 'no_reply') {
    for (let i = 0; i < 4; i++) {
      world.clock.now = new Date(world.clock.now.getTime() + 31 * 60_000);
      await runDueReminders(ctx, Date.now() + 5_000);
    }
    const [r] = await db.query(`select count(*) filter (where kind = 'reminder')::int as sent, bool_or(c.needs_human) as human from messages m join conversations c on c.id = m.conversation_id where c.id = $1`, [played.conversationId]);
    if (r!.sent !== 1 || !r!.human) problems.push(`reminders: ${r!.sent}, person: ${r!.human}`);
  }
  return problems;
}

function add(scores: Scores, name: string, passed: boolean) {
  const score = (scores[name] ??= { passed: 0, total: 0 });
  score.total++;
  if (passed) score.passed++;
}
const show = (scores: Scores) =>
  console.table(Object.fromEntries(Object.entries(scores).map(([name, s]) => [name, { ...s, percent: ((100 * s.passed) / s.total).toFixed(1) }])));

// Client data, not in the repo. Our own cases run without it.
const needsSamples = runs('samples') || runs('faults');
const samples: Sample[] = needsSamples ? readFileSync('data/raw/sample_conversations.jsonl', 'utf8').trim().split('\n').map((line) => JSON.parse(line)) : [];
const samplePincodes = samples.flatMap((s) => s.gold.pincode ?? []);

const all: Scores = {};
const byOutcome: Scores = {};
const byLanguage: Scores = {};
for (const sample of runs('samples') ? samples : []) {
  const problems = await playSample(sample);
  add(all, 'samples', !problems.length);
  add(byOutcome, sample.gold.action, !problems.length);
  add(byLanguage, sample.language, !problems.length);
  // The id is enough to look a failure up. Values could contain an address, so they are not printed.
  if (problems.length) console.log('FAIL', sample.conversation_id, sample.gold.action, sample.language, problems.map((p) => p.split(':')[0]).join(', '));
}

const ownByLanguage: Scores = {};
for (const c of runs('own') ? loadCases() : []) {
  const { world, ctx } = await newInstance(c.now ? new Date(c.now) : undefined);
  const { problems, played } = await runCase(ctx, world, c);
  add(all, 'own cases', !problems.length);
  add(ownByLanguage, c.id.startsWith('s') ? 'second set' : /^t\d/.test(c.id) ? 'third set' : /^u\d/.test(c.id) ? 'fourth set' : /^v\d/.test(c.id) ? 'notes and received' : c.id.slice(0, 2), !problems.length);
  if (problems.length) console.log('FAIL', c.id, JSON.stringify(c.t), problems.join('; '), '| templates:', played.answers.map((a) => a.templates.join('+')).join(' / '));
}

// The same customers with a TMS that loses answers or fails: the result must be the same, and nothing may be written twice.
const faultSets: Fault[][] = [['lost_response'], ['lost_response_key_forgotten'], ['error_before'], ['error_after'], ['error_before', 'lost_response']];
const withWrite = samples.filter((s) => WRITES[s.gold.action]).filter((_, i) => i % 3 === 0);
for (const [i, sample] of runs('faults') ? withWrite.entries() : []) {
  const faults = faultSets[i % faultSets.length]!;
  const problems = await playSample(sample, faults);
  add(all, 'samples with TMS faults', !problems.length);
  if (problems.length) console.log('FAIL with', faults.join('+'), sample.conversation_id, sample.gold.action, problems.map((p) => p.split(':')[0]).join(', '));
}

for (const scores of [all, byOutcome, byLanguage, ownByLanguage]) if (Object.keys(scores).length) show(scores);
await database.close();

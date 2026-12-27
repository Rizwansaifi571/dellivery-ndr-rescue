import type { Context } from '../../context';
import { addEvent } from '../../events';
import { allow } from '../../limits';
import { errorFields } from '../../logger';
import { addDays } from '../../rules/dates';
import type { Ndr } from '../../tms/types';
import type { AddressField } from '../address';
import { takeNote } from '../notes';
import { normalise } from '../text';
import type { Facts, Intent } from '../understand';
import { has } from '../words';
import { maskForLlm } from './mask';
import { type LlmAnswer, activeProviders, llmAnswer } from './providers';

const READS_PER_CHAT = 5; // a day

/**
 * Second opinion on a message the rules did not understand. It only adds facts: decide() still makes every decision, and
 * the customer still has to confirm. Returns null if there is no key, no time, no quota or no useful answer.
 */
export async function readWithLlm(
  ctx: Context,
  input: { about: { tenantId: number; awb: string; conversationId: string }; text: string; facts: Facts; asked: AddressField | null; customer: Ndr['customer']; address: Ndr['address']; today: string },
): Promise<Facts | null> {
  const providers = activeProviders(ctx.config);
  if (!providers.length || input.asked || looksLikeAddress(input.text)) return null; // addresses never leave our system

  // Notes for the delivery person often name a neighbour, and the rules have already read them.
  const message = maskForLlm(takeNote(input.text).rest, input.customer, input.address).slice(0, 500);
  if (!/\p{L}/u.test(message)) return null;
  // Nobody can use up the free quota with one chat. The rules go on answering.
  if (!(await allow(ctx.db, `llm:${input.about.conversationId}`, READS_PER_CHAT, 86_400))) return null;
  for (const provider of providers) {
    const [paused] = await ctx.db.query('select 1 from llm_pauses where provider = $1 and paused_until > $2', [provider.name, ctx.now()]);
    if (paused) continue;

    const started = Date.now();
    const record = (ok: boolean, error: string | null, usage?: { inputTokens?: number; outputTokens?: number }) => {
      ctx.log.info('llm call', { provider: provider.name, model: provider.model, ok, code: error, ms: Date.now() - started });
      return ctx.db.query(
        'insert into llm_calls (conversation_id, provider, model, input_tokens, output_tokens, ms, ok, error) values ($1, $2, $3, $4, $5, $6, $7, $8)',
        [input.about.conversationId, provider.name, provider.model, usage?.inputTokens ?? null, usage?.outputTokens ?? null, Date.now() - started, ok, error],
      );
    };
    try {
      const { url, init } = provider.request(message, input.today, provider.model, provider.key);
      const response = await ctx.fetch(url, { ...init, signal: AbortSignal.timeout(ctx.config.llm.timeoutMs) });
      if (!response.ok) {
        const quota = response.status === 429;
        const askedToWaitMs = (Number(response.headers.get('retry-after')) || 0) * 1000; // seconds for a limit per minute, hours for one per day
        await pause(ctx, provider.name, askedToWaitMs || (quota ? ctx.config.llm.pauseMs : ctx.config.llm.downMs));
        await record(false, `HTTP_${response.status}`);
        continue;
      }
      const usage = provider.read(await response.json());
      const answer = llmAnswer.safeParse(parseJson(usage.text));
      await record(answer.success, answer.success ? null : 'BAD_JSON', usage);
      if (!answer.success) continue;
      const facts = toFacts(answer.data, input.facts, input.today);
      const read = { intent: answer.data.intent, helped: facts !== null, provider: provider.name, inputTokens: usage.inputTokens ?? 0, outputTokens: usage.outputTokens ?? 0 };
      await addEvent(ctx.db, { ...input.about, type: 'ai_read', detail: read });
      return facts;
    } catch (error) {
      await pause(ctx, provider.name, ctx.config.llm.downMs); // too slow or not reachable: do not let the next customer wait, too
      await record(false, String(errorFields(error).errorName));
    }
  }
  return null;
}

const INTENT_FACTS: Record<LlmAnswer['intent'], Intent | null> = {
  reschedule: null, pay_online: 'prepaid', return_order: 'return', discount_or_refund: 'discount', change_address: 'address',
  wrong_person: 'wrong_person', talk_to_human: 'human', already_received: 'received', abuse: 'abuse', off_topic: 'off_topic', unclear: null,
};

function toFacts(answer: LlmAnswer, facts: Facts, today: string): Facts | null {
  const intent = INTENT_FACTS[answer.intent];
  const isSlot = answer.intent === 'reschedule';
  const day = isSlot && answer.days_from_today !== null ? addDays(today, answer.days_from_today) : null;
  const slot = isSlot ? answer.slot : null;
  if (!intent && !day && !slot) return null;
  // answer stays null: a "yes" is only ever accepted from the customer's own words.
  return { ...facts, answer: null, intents: intent ? [intent] : [], day, slot };
}

function looksLikeAddress(text: string): boolean {
  const words = normalise(text);
  return has(words, 'addressWord') || /\d{4,}/.test(words);
}

/** Out of quota or down: every instance skips this provider for a while. */
async function pause(ctx: Context, provider: string, waitMs: number): Promise<void> {
  const ms = Math.min(waitMs, 24 * 3_600_000);
  await ctx.db.query(
    'insert into llm_pauses (provider, paused_until) values ($1, $2) on conflict (provider) do update set paused_until = excluded.paused_until',
    [provider, new Date(ctx.now().getTime() + ms)],
  );
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

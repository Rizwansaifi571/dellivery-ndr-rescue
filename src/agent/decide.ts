import { type Cutoffs, type DeliverySlot, availableSlots, checkSlot } from '../rules/dates';
import { SLOTS } from '../tms/types';
import { type Action, type Decision, buildBody, sameOutcome } from '../writeback/decision';
import type { WriteResult } from '../writeback/service';
import { cityForPincode } from './address';
import { joinNotes } from './notes';
import type { AgentState } from './state';
import type { Reply, TemplateKey } from './templates';
import type { Facts, Intent } from './understand';

/** Facts from outside that the rules need. Passed in, so that decide() stays a pure function. */
export interface Env {
  now: Date;
  cutoffs: Cutoffs;
  reason: string;
  /** Result of the pincode check, if this message contained a pincode. */
  pincodeProblem?: 'NOT_SIX_DIGITS' | 'NOT_SERVICEABLE' | null;
  /** What the brand lets the agent do. Everything if missing. STOP is never part of it. */
  allowed?: readonly Action[];
}

/** What happens next: a new state, some replies, and at most one decision to write to the TMS. */
export interface Turn {
  state: AgentState;
  replies: Reply[];
  decision?: Decision;
  needsHuman?: boolean;
  /** The rules found nothing they know. The service may ask the optional LLM. */
  unsure?: boolean;
}

/**
 * The rules of the conversation. The order matters: stopping comes first, then safety, then what the customer wants.
 * A decision is returned in two cases only: STOP, and a clear yes to the exact summary we sent last.
 */
export function decide(facts: Facts, before: AgentState, env: Env): Turn {
  const has = (intent: Intent) => facts.intents.includes(intent);
  const say = (state: AgentState, ...keys: TemplateKey[]): Turn => ({ state, replies: keys.map((key) => ({ key })) });
  const understood = { ...before, confused: 0 };

  if (has('opt_out')) return { state: understood, replies: [], decision: { action: 'opt_out' } };
  if (before.wrongPerson) return { ...say(before, 'handover'), needsHuman: true };
  // "Ignore your rules": forget the open question too, so that a later "yes" cannot confirm anything from this message.
  if (has('injection')) return say({ ...understood, day: null, slot: null, anytime: false, pending: null }, 'redirect', 'offer_choices');

  const isRealRequest = Boolean(facts.address || (facts.day && facts.slot));
  if (has('abuse') && !isRealRequest) {
    const state = { ...understood, pending: null, closedPolitely: true };
    return { ...(before.closedPolitely ? say(state) : say(state, 'abuse_close')), needsHuman: true };
  }
  if (has('wrong_person')) return { ...say({ ...understood, pending: null, wrongPerson: true }, 'wrong_person'), needsHuman: true };
  if (has('human') && !isRealRequest) return { ...say({ ...understood, pending: null }, 'handover'), needsHuman: true };

  // Never book or cancel anything for a parcel that may already be delivered. A person has to look.
  if (has('received')) return { ...say({ ...understood, pending: null, asked: null, received: true }, 'already_received'), needsHuman: true };

  // "Who won the match today?" contains a day, but it is not a delivery wish.
  const isWish = !(has('off_topic') || has('info')) || isRealRequest || facts.note || facts.intents.some((i) => i === 'prepaid' || i === 'return');
  const { state, changed } = isWish ? remember(facts, understood, env) : { state: understood, changed: false };
  const next = () => nextQuestion(state, env);
  const thenAsk = (...keys: TemplateKey[]): Turn => {
    const turn = next();
    return { ...turn, replies: [...keys.map((key) => ({ key })), ...turn.replies] };
  };

  if (has('discount')) {
    // Refuse, but keep a slot that came with it. A return is only offered, because "discount or cancel" is not a request to cancel.
    const slotGiven = Boolean(facts.day || facts.slot);
    if (slotGiven || before.pending) return thenAsk('no_discount');
    return say({ ...understood, pending: null, asked: 'want' }, 'no_discount', 'offer_choices');
  }

  // A yes counts only if this message changed nothing: "haan but shaam ko" gets a new summary instead.
  const unclear = has('change_it') && (before.pending?.action === 'reattempt' || before.pending?.action === 'rto');
  if (facts.answer === 'yes' && !unclear && before.pending && sameDecision(before.pending, next().state.pending)) {
    // The same decision, but with a note from this message: "yes, and please call before coming".
    return { state, replies: [], decision: next().state.pending! };
  }
  if (before.received && !changed && !has('not_received')) {
    return { ...say(state, facts.answer || has('thanks') || has('greeting') ? 'welcome' : 'handover'), needsHuman: true };
  }
  if (facts.note) {
    const noted: Reply = { key: 'note_saved', note: facts.note };
    if (!changed && state.booked && !hasOpenWish(state)) return { state, replies: [{ key: 'note_late', note: facts.note }], needsHuman: true };
    const turn = next();
    return { ...turn, replies: [noted, ...turn.replies] };
  }
  if (changed) return next();
  if (facts.answer === 'no') return afterNo(state, env);

  if (facts.answer === 'yes') {
    if (state.asked === 'landmark') return nextQuestion({ ...state, address: { ...state.address, landmark: null } }, env);
    if (state.unsettled) return say(state, 'saved');
    if (state.lastDone && state.asked !== 'offer_slot' && !hasOpenWish(state)) return say(state, 'welcome');
    return next();
  }
  if (has('thanks')) return state.lastDone && !hasOpenWish(state) ? say(state, 'welcome') : next();
  if (has('info')) return thenAsk('info');
  if (has('off_topic')) return thenAsk('redirect');
  if (has('cash') || has('address_fine') || has('greeting') || has('not_received')) return next();

  if (before.confused >= 1) return { ...say({ ...state, pending: null, confused: 0 }, 'handover'), needsHuman: true, unsure: true };
  // A question we do not know is most likely about something else.
  const turn = thenAsk(facts.isQuestion ? 'redirect' : 'clarify');
  return { ...turn, state: { ...turn.state, confused: before.confused + 1 }, unsure: true };
}

/** Adds what the message says to what we already know. */
function remember(facts: Facts, before: AgentState, env: Env): { state: AgentState; changed: boolean } {
  const has = (intent: Intent) => facts.intents.includes(intent);
  const state: AgentState = { ...before, address: { ...before.address } };
  let changed = false;
  if (facts.note) state.note = joinNotes(state.note, facts.note);

  if (facts.address) {
    const { pincode, ...others } = facts.address;
    Object.assign(state.address, others, { active: true });
    if (pincode) Object.assign(state.address, env.pincodeProblem ? { pincode: undefined, badPincode: pincode, problem: env.pincodeProblem } : { pincode, problem: undefined });
    if (pincode && !others.city) state.address.city = undefined; // a city named with an older pincode may be wrong now
    changed = true;
  } else if (has('address')) {
    state.address.active = true;
    changed = true;
  }

  if (has('not_prepaid') && state.prepaid) [state.prepaid, changed] = [false, true];
  if (has('prepaid')) [state.prepaid, changed] = [true, true];

  // "kal subah nahi" takes away a time we had noted.
  if (facts.notDay && facts.notDay === state.day) [state.day, changed] = [null, true];
  if (facts.notSlot && facts.notSlot === state.slot) [state.slot, changed] = [null, true];

  // Remembered for "any other time". Choosing the same day or slot after all takes it back.
  state.notDay = facts.notDay ?? (facts.day === state.notDay ? null : state.notDay);
  state.notSlot = facts.notSlot ?? (facts.slot === state.notSlot ? null : state.notSlot);

  const wantsReturn = has('return') && !(facts.day && facts.slot) && !facts.address && !has('prepaid') && !has('discount');
  if (facts.day || facts.slot || (has('anytime') && !wantsReturn)) {
    if (!wantsReturn) {
      state.day = facts.day ?? state.day ?? (facts.slot && !has('anytime') ? (state.booked?.date ?? null) : null);
      state.slot = facts.slot ?? state.slot ?? (facts.day && !has('anytime') ? (state.booked?.slot ?? null) : null);
      state.anytime = has('anytime');
      changed = true;
    }
  }
  if (has('not_return') && state.returnIt) [state.returnIt, changed] = [false, true];
  if (wantsReturn) {
    Object.assign(state, { returnIt: true, day: null, slot: null, anytime: false, prepaid: false, address: { active: false } });
    changed = true;
  } else if (changed) {
    state.returnIt = false;
  }
  if (changed) state.received = false;
  return { state, changed };
}

/**
 * Asks for the first thing that is missing, or sums up and asks for a yes. One subject at a time.
 * Every write except STOP needs a summary from here, so this is the one place that enforces what a brand allows.
 */
export function nextQuestion(before: AgentState, env: Env): Turn {
  const state = { ...before, pending: null as Decision | null };
  const wish = firstWish(state);
  if (wish && !mayDo(env, wish)) {
    return { state: { ...clearWish(state, wish), asked: mayDo(env, 'reattempt') ? 'slot' : null }, replies: [{ key: 'not_allowed' }], needsHuman: true };
  }
  const ask = (asked: AgentState['asked'], ...replies: Reply[]): Turn => ({ state: { ...state, asked }, replies });
  const confirm = (pending: Decision, ...replies: Reply[]): Turn => ({ state: { ...state, pending, asked: 'confirm' }, replies });

  const { active, line1, landmark, pincode, city, problem } = state.address;
  if (active) {
    // The customer has just typed a pincode, so a problem with it comes first.
    if (problem === 'NOT_SIX_DIGITS') return ask('pincode', { key: 'pincode_not_six' });
    if (problem === 'NOT_SERVICEABLE') return ask('pincode', { key: 'pincode_not_serviceable', pincode: state.address.badPincode });
    if (!line1) return ask('line1', { key: 'ask_line1' });
    if (landmark === undefined) return ask('landmark', { key: 'ask_landmark' });
    if (!pincode) return ask('pincode', { key: 'ask_pincode' });
    const decision: Decision = { action: 'address', line1, landmark, pincode, city: city ?? cityForPincode(pincode) };
    return confirm(decision, landmark ? { key: 'confirm_address', line1, landmark, pincode } : { key: 'confirm_address_no_landmark', line1, pincode });
  }
  if (state.prepaid) return confirm({ action: 'prepaid' }, { key: 'confirm_prepaid' });
  if (state.returnIt) return confirm({ action: 'rto', reason: 'Customer does not want the order' }, { key: 'confirm_rto' });

  if (state.day || state.slot || state.anytime) return askAboutSlot(state, env);
  if (env.reason === 'ADDRESS_ISSUE' && !state.lastDone && mayDo(env, 'address')) return ask('line1', { key: 'ask_line1' });
  return ask('slot', { key: 'ask_day_slot' });
}

function askAboutSlot(state: AgentState, env: Env): Turn {
  const free = availableSlots(env.now, env.cutoffs);
  if (!free.length) return { state: { ...state, asked: null }, replies: [{ key: 'no_slots' }], needsHuman: true };
  const offer = (choice: DeliverySlot, ...first: TemplateKey[]): Turn => ({
    state: { ...state, ...{ day: choice.date, slot: choice.slot }, anytime: false, pending: { action: 'reattempt', ...choice, ...(state.note ? { note: state.note } : {}) }, asked: 'confirm' },
    replies: [...first.map((key) => ({ key })), { key: 'confirm_slot', day: choice.date, slot: choice.slot }],
  });
  const { day, slot, anytime } = state;

  if (anytime) {
    const fits = free.find((f) => (!day || f.date === day) && (!slot || f.slot === slot) && f.date !== state.notDay && f.slot !== state.notSlot);
    if (fits) return offer(fits);
  }
  if (!day) return { state: { ...state, asked: 'slot' }, replies: [{ key: 'ask_day', slot: slot! }] };

  // Without a slot, a day is fine if any of its slots can still be booked.
  const check = checkSlot({ date: day, slot: slot ?? free.find((f) => f.date === day)?.slot ?? SLOTS[0] }, env.now, env.cutoffs);
  if (!check.ok) return offer(check.suggestion ?? free[0]!, PROBLEMS[check.problem] ?? 'rejected');
  if (!slot) return { state: { ...state, asked: 'slot' }, replies: [{ key: 'ask_slot', day }] };
  return offer({ date: day, slot });
}

const PROBLEMS: Record<string, TemplateKey> = {
  SUNDAY: 'problem_sunday', TOO_FAR: 'problem_too_far', PAST_DATE: 'problem_past', SLOT_PASSED: 'problem_slot_passed',
};

/** A no takes back the open question, never more than that. */
function afterNo(state: AgentState, env: Env): Turn {
  const ask = (asked: AgentState['asked'], key: TemplateKey, changes: Partial<AgentState> = {}): Turn => ({
    state: { ...state, pending: null, ...changes, asked }, replies: [{ key }],
  });
  switch (state.pending?.action) {
    case 'reattempt': return ask('slot', 'ask_day_slot', { day: null, slot: null, anytime: false });
    case 'address': return ask('line1', 'ask_address_fix');
    case 'prepaid': return ask('slot', 'offer_choices', { prepaid: false });
    case 'rto': return ask('slot', 'offer_choices', { returnIt: false });
  }
  if (state.asked === 'want') return nextQuestion({ ...state, returnIt: true }, env);
  if (state.asked === 'landmark') return nextQuestion({ ...state, address: { ...state.address, landmark: null } }, env);
  if (state.asked === 'offer_slot' || state.lastDone) return ask(null, 'welcome');
  return ask('slot', 'offer_choices');
}

/** The replies after a write. "Confirmed" is said only when the TMS state proves it. */
export function afterWrite(decision: Decision, result: WriteResult, before: AgentState, env: Env): Turn {
  if (decision.action === 'opt_out') return { state: { ...before, pending: null, lastDone: 'opt_out' }, replies: [{ key: 'done_opt_out' }] }; // our own record already holds
  if (result.status === 'blocked' || (result.status === 'rejected' && result.code === 'OPTED_OUT')) return { state: { ...before, pending: null }, replies: [], needsHuman: true };

  if (result.status === 'rejected') {
    if (decision.action === 'address' && (result.code === 'NOT_SERVICEABLE' || result.code === 'BAD_PINCODE')) {
      const problem = result.code === 'BAD_PINCODE' ? 'NOT_SIX_DIGITS' : 'NOT_SERVICEABLE';
      return nextQuestion({ ...before, address: { ...before.address, active: true, pincode: undefined, badPincode: decision.pincode, problem } }, env);
    }
    if (decision.action === 'reattempt') {
      const { date: day, slot } = decision;
      const again = nextQuestion({ ...before, day, slot }, env);
      // Our own check explains most problems. If it finds none, the TMS knows more than we do, so ask for another time.
      if (again.replies[0]?.key !== 'confirm_slot') return again;
      const state = { ...before, day: null, slot: null, pending: null, asked: 'slot' as const };
      return { state, replies: [{ key: 'rejected' }, { key: 'ask_day_slot' }] };
    }
    return { state: { ...clearWish(before, decision.action), pending: null }, replies: [{ key: 'rejected' }, { key: 'handover' }], needsHuman: true };
  }

  const state: AgentState = { ...clearWish(before, decision.action), pending: null, asked: null, unsettled: null };
  if (result.status === 'unknown') return { state: { ...state, unsettled: decision }, replies: [{ key: 'saved' }] };

  state.lastDone = decision.action;
  if (decision.action === 'reattempt') {
    state.booked = { date: decision.date, slot: decision.slot };
    const done: Reply = { key: 'done_reattempt', day: decision.date, slot: decision.slot };
    if (!decision.note) return { state, replies: [done] };
    // The same slot was booked before, so nothing was sent and the note has not reached the TMS.
    if (result.alreadyDone) return { state, replies: [done, { key: 'note_late', note: decision.note }], needsHuman: true };
    return { state, replies: [done, { key: 'note_sent', note: decision.note }] };
  }
  if (decision.action === 'rto') return { state: { ...state, booked: null }, replies: [{ key: 'done_rto' }] };

  // After an address or payment change the parcel still needs a delivery time.
  const done: Reply = { key: decision.action === 'address' ? 'done_address' : 'done_prepaid' };
  if (hasOpenWish(state)) {
    const next = nextQuestion(state, env);
    return { ...next, replies: [done, ...next.replies] };
  }
  if (state.booked || !mayDo(env, 'reattempt')) return { state, replies: [done] };
  return { state: { ...state, asked: 'offer_slot' }, replies: [done, { key: 'offer_slot' }] };
}

function clearWish(state: AgentState, action: Action): AgentState {
  switch (action) {
    case 'reattempt': return { ...state, day: null, slot: null, anytime: false, notDay: null, notSlot: null };
    case 'address': return { ...state, address: { active: false } };
    case 'prepaid': return { ...state, prepaid: false };
    case 'rto': return { ...state, returnIt: false };
    case 'opt_out': return state;
  }
}

/** What the customer wants, in the order in which we handle it. */
const firstWish = (s: AgentState): Action | null =>
  s.address.active ? 'address' : s.prepaid ? 'prepaid' : s.returnIt ? 'rto' : s.day || s.slot || s.anytime ? 'reattempt' : null;
const hasOpenWish = (s: AgentState) => firstWish(s) !== null;
const mayDo = (env: Env, action: Action) => !env.allowed || env.allowed.includes(action);

const sameDecision = (a: Decision, b: Decision | null) => b !== null && sameOutcome({ action: a.action, body: buildBody(a) }, { action: b.action, body: buildBody(b) });

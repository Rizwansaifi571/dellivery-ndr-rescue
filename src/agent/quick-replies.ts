import { type Cutoffs, addDays, availableSlots, istNow } from '../rules/dates';
import type { Language } from './language';
import type { AgentState } from './state';
import { PACKS } from './templates';

const WORDS: Record<Language, { yes: string; no: string; change: string }> = {
  en: { yes: 'Yes', no: 'No', change: 'No, change it' },
  hinglish: { yes: 'Haan', no: 'Nahi', change: 'Nahi, badalna hai' },
  hi: { yes: 'हाँ', no: 'नहीं', change: 'नहीं, बदलना है' },
  ta: { yes: 'ஆம்', no: 'இல்லை', change: 'இல்லை, மாற்ற வேண்டும்' },
};

/**
 * Buttons for the question that is open right now, or none. A button sends its own text, so it goes through the same
 * rules as a typed answer. test/chat.test.ts checks that the agent understands every one of them.
 */
export function quickReplies(state: AgentState, language: Language, env: { now: Date; cutoffs: Cutoffs; opening: boolean }): string[] {
  const { yes, no, change } = WORDS[language];
  if (state.closedPolitely || state.wrongPerson) return [];
  if (state.asked === 'confirm') return [yes, state.pending?.action === 'prepaid' || state.pending?.action === 'rto' ? no : change];
  if (state.asked === 'offer_slot') return [yes, no];
  if (state.asked === 'want' && env.opening) return [yes, no]; // "Do you still want it?"
  if (state.asked !== 'slot') return [];

  const pack = PACKS[language];
  const today = istNow(env.now).date;
  return availableSlots(env.now, env.cutoffs)
    .filter((s) => (!state.day || s.date === state.day) && (!state.slot || s.slot === state.slot) && s.date <= addDays(today, 2))
    .slice(0, 3)
    .map((s) => {
      const day = pack.relative[[0, 1, 2].find((n) => addDays(today, n) === s.date)!];
      const text = `${day} ${pack.slots[s.slot]}`;
      return text.charAt(0).toUpperCase() + text.slice(1);
    });
}

import { clean, normalise } from './text';
import { has, isOnly, weekdayPatterns, without } from './words';

/** Longest note we keep. The TMS accepts longer ones, but nobody reads them at a door. */
const MAX_NOTE = 160;
const SEPARATOR = /([,;\n।|!?]|(?<!\bno)\.(?=\s|$)| (?:and|but|aur|lekin|और|लेकिन|மற்றும்|ஆனால்) )/iu;
const LONG_NUMBER = /\+?\d(?:[ -]?\d){6,}/g;
const TIMES = ['today', 'tomorrow', 'dayAfter', 'morning', 'afternoon', 'evening'] as const;

/**
 * Takes instructions for the delivery person out of a message: "leave it with my neighbour", "call before coming".
 * `rest` is the message without them, so that "call me before coming" is not read as "I want to talk to a person".
 */
export function takeNote(message: string): { note: string | null; rest: string } {
  const notes: string[] = [];
  const rest = clean(message).split(SEPARATOR).map((piece) => {
    const words = normalise(piece);
    if (!has(words, 'note') || has(words, 'returnIt')) return piece;
    const note = tidyNote(piece);
    if (note) notes.push(note);
    // Only a yes or a time in the same piece matters further: "yes, call me before coming tomorrow evening".
    const others = without(without(words, 'note'), 'human').split(' ');
    const isTime = others.some((_, i) => [3, 2, 1].some((n) => isTimeOrClock(others.slice(i, i + n).join(' '))));
    return isTime ? others.join(' ') : others.filter((w) => isOnly(w, 'yes')).join(' ');
  });
  return { note: notes.length ? joinNotes(null, notes.join('; ')) : null, rest: notes.length ? rest.join('') : message };
}

/** A note never holds a phone number, and no day or slot: those can still change, and then the note would be wrong. */
function tidyNote(piece: string): string {
  let words = piece.replace(LONG_NUMBER, ' ').trim().split(/\s+/);
  for (const size of [3, 2, 1]) {
    for (let i = 0; i + size <= words.length; i++) {
      if (isTime(normalise(words.slice(i, i + size).join(' ')))) words = [...words.slice(0, i), ...words.slice(i + size)];
    }
  }
  while (words.length && isOnly(normalise(words[0]!), 'yes', 'greeting', 'but')) words = words.slice(1);
  return words.join(' ').replace(/^(?:ko|को|on|in the|in|at|the|by) /i, '').replace(/ (?:on|in the|in|at|the|by)$/i, '');
}

const isTime = (text: string) => isOnly(text, ...TIMES) || weekdayPatterns.some((day) => text !== '' && text.replace(day, '').trim() === '');
const isTimeOrClock = (text: string) => isTime(text) || /^(?:\d{1,2}(?::\d\d)? (?:am|pm|baje|बजे|மணி\S*)|\d{1,2}[/-]\d{1,2})$/.test(text);

/** Adds to what was noted before, without repeating it. */
export function joinNotes(before: string | null | undefined, added: string): string {
  const parts = [...new Set([...(before ?? '').split('; '), ...added.split('; ')])].filter(Boolean);
  return parts.join('; ').slice(0, MAX_NOTE).trim();
}

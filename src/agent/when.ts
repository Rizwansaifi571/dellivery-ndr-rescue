import { addDays } from '../rules/dates';
import type { Slot } from '../tms/types';
import { has, monthPatterns, pattern, weekdayPatterns } from './words';

/** What the customer said about time. "notDay" and "notSlot" are choices they ruled out: "kal nahi, parso". */
export interface When {
  day: string | null;
  slot: Slot | null;
  notDay: string | null;
  notSlot: Slot | null;
}

interface Mention<T> {
  start: number;
  end: number;
  value: T;
}

const NUMBER_WORDS: Record<string, number> = {
  one: 1, two: 2, three: 3, ek: 1, do: 2, teen: 3, 'एक': 1, 'दो': 2, 'तीन': 3, 'ஒரு': 1, 'இரண்டு': 2, 'ரெண்டு': 2, 'மூன்று': 3, 'மூணு': 3, oru: 1, rendu: 2, irandu: 2, moonu: 3, a: 1,
};
const NUMBER = `(\\d{1,2}|${Object.keys(NUMBER_WORDS).join('|')})`;
const DAYS = '(?:days?|din|dino|दिन|दिनों|நாள்|நாட்கள்|நாளில்|நாட்களில்|naal|naala)';
const HOUR_WORD = '(?:am|pm|a m|p m|baje|बजे|மணி[^ |]*|mani|maniku|manikku|oclock|hrs)';

/** `text` comes from normalise(); `today` is the date in India. */
export function findWhen(text: string, today: string): When {
  // "Good morning, come in the evening" is not about the morning.
  const words = text.replace(pattern('greeting'), blank);
  const days = findDays(words, today);
  const slots = findSlots(words);
  const all = [...days, ...slots];

  // A mention is ruled out when "not" stands before it, or in the words that follow it.
  const ruledOut = (m: Mention<unknown>) => /(?:^| )(?:not|no|except)(?: on| in the)? $/.test(words.slice(0, m.start)) || has(tail(words, m, all), 'negation');
  // "I was not home today": the past, so not a wish. Slots right after the day belong to the same sentence.
  const isPast = (m: Mention<unknown>) => has(tail(words, m, days), 'past') || /(?:^| )(?:was|were|came)(?: [^ |]+){0,4} $/.test(words.slice(0, m.start));

  const wanted = <T,>(list: Mention<T>[]) => list.filter((m) => !ruledOut(m) && !isPast(m)).at(-1)?.value ?? null; // the last word counts
  const refused = <T,>(list: Mention<T>[]) => list.filter((m) => ruledOut(m)).at(-1)?.value ?? null;
  return { day: wanted(days), slot: wanted(slots), notDay: refused(days), notSlot: refused(slots) };
}

function findDays(text: string, today: string): Mention<string>[] {
  const found: Mention<string>[] = [];
  let left = text;
  // Each find is blanked out, so that "day after tomorrow" is not read again as "tomorrow".
  const take = (regex: RegExp, value: (m: RegExpMatchArray) => string | null) => {
    left = left.replace(regex, (...args) => {
      const groups = args.slice(0, -2) as unknown as RegExpMatchArray;
      const start = args.at(-2) as number;
      const date = value(groups);
      if (!date) return groups[0]!;
      found.push({ start, end: start + groups[0]!.length, value: date });
      return blank(groups[0]!);
    });
  };
  const inDays = (n: number) => () => addDays(today, n);

  monthPatterns.forEach((month, i) => {
    take(join('(\\d{1,2})(?: ?(?:st|nd|rd|th))?(?: of)? ', month), (m) => nearestDate(today, Number(m[1]), i + 1));
    take(join('', month, ' (\\d{1,2})(?:st|nd|rd|th)?(?= |$)'), (m) => nearestDate(today, Number(m[1]), i + 1));
  });
  take(/(?<=^| )(\d{1,2})[/-](\d{1,2})(?:[/-](?:20)?\d{2})?(?= |$)/g, (m) => nearestDate(today, Number(m[1]), Number(m[2])));
  take(pattern('nextWeek'), inDays(7));
  take(pattern('dayAfter'), inDays(2));
  take(new RegExp(`(?<=^| )(?:in|after|within) ${NUMBER} ${DAYS}(?= |$)|(?<=^| )${NUMBER} ${DAYS} (?:later|baad|ke baad|बाद|के बाद|கழித்து|kazhichu|kalichu|after)(?= |$)`, 'gu'),
    (m) => addDays(today, toNumber(m[1] ?? m[2]!)));
  take(pattern('tomorrow'), inDays(1));
  take(pattern('today'), inDays(0));
  weekdayPatterns.forEach((weekday, i) => take(weekday, () => addDays(today, (i - weekdayOf(today) + 7) % 7)));
  // "31 ko", "31st", "on 31"
  take(/(?<=^| )(\d{1,2}) ?(?:st|nd|rd|th|ko|को|tarikh|tareekh|तारीख|தேதி|thethi|date)(?= |$)/gu, (m) => nearestDate(today, Number(m[1])));
  take(/(?<=(?:^| )(?:on|on the) )(\d{1,2})(?= |$)/g, (m) => nearestDate(today, Number(m[1])));
  return found.sort((a, b) => a.start - b.start);
}

function findSlots(text: string): Mention<Slot>[] {
  const named = (['morning', 'afternoon', 'evening'] as const).flatMap((slot) =>
    [...text.matchAll(pattern(slot))].map((m) => ({ start: m.index, end: m.index + m[0].length, value: slot })),
  );
  // "shaam 5 baje": the word is clearer than the number. Only "10 baje" alone is read as a clock time.
  const found = named.length ? named : clockTimes(text);
  return found.sort((a, b) => a.start - b.start);
}

function clockTimes(text: string): Mention<Slot>[] {
  const time = new RegExp(`(?<=^| )(?:(after|before|by|at|around|post|till|between|from) )?(\\d{1,2})(?::(\\d{2}))?(?: ?(${HOUR_WORD}))?(?= |$)(?: (se pehle|se pahle|से पहले|ke baad|के बाद|முன்*))?`, 'gu');
  const found: Mention<Slot>[] = [];
  for (const m of text.matchAll(time)) {
    const [all, before, hourText, minutes, unit, after] = m;
    if (!before && !minutes && !unit) continue; // a bare number is not a time
    let hour = Number(hourText);
    if (hour > 23) continue;
    if (/^p/.test(unit ?? '') && hour < 12) hour += 12;
    else if (!/^a/.test(unit ?? '') && hour >= 1 && hour <= 7) hour += 12; // nobody books 5 at night
    if (before === 'before' || /pehle|pahle|पहले|முன்/.test(after ?? '')) hour -= 2;
    found.push({ start: m.index, end: m.index + all.length, value: hour < 12 ? 'morning' : hour < 16 ? 'afternoon' : 'evening' });
  }
  return found;
}

/** The words after a mention, up to the next mention or the end of the sentence. */
function tail(text: string, mention: Mention<unknown>, others: Mention<unknown>[]): string {
  const next = Math.min(...others.filter((o) => o.start >= mention.end).map((o) => o.start), text.length);
  return text.slice(mention.end, next).split('|')[0]!.trim();
}

/** Picks the month and year closest to today, so that "2 Jan" said in December means next month. */
function nearestDate(today: string, day: number, month?: number): string | null {
  const [year, thisMonth] = today.split('-').map(Number) as [number, number];
  const candidates = month
    ? [year - 1, year, year + 1].map((y) => Date.UTC(y, month - 1, day))
    : [-1, 0, 1].map((shift) => Date.UTC(year, thisMonth - 1 + shift, day));
  const real = candidates.map((ms) => new Date(ms)).filter((d) => d.getUTCDate() === day && (!month || d.getUTCMonth() === month - 1));
  const distance = (d: Date) => Math.abs(d.getTime() - Date.parse(`${today}T00:00:00Z`));
  return real.sort((a, b) => distance(a) - distance(b))[0]?.toISOString().slice(0, 10) ?? null;
}

const weekdayOf = (date: string) => new Date(`${date}T00:00:00Z`).getUTCDay();
const toNumber = (text: string) => NUMBER_WORDS[text] ?? Number(text);
const blank = (match: string) => '#'.repeat(match.length);
const join = (before: string, middle: RegExp, after = '') => new RegExp(`(?<=^| )${before}${middle.source}${after}`, 'gu');


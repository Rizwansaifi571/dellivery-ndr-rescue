import { normalise, wordPattern } from '../text';
import { en } from './en';
import { hi } from './hi';
import { hinglish } from './hinglish';
import { ta } from './ta';
import type { Topic, Words } from './types';

const LANGUAGES: Words[] = [en, hinglish, hi, ta];
const TOPICS = Object.keys(en).filter((key) => key !== 'weekdays' && key !== 'months') as Topic[];

const patterns = Object.fromEntries(TOPICS.map((topic) => [topic, wordPattern(LANGUAGES.flatMap((l) => l[topic]))])) as Record<Topic, RegExp>;

/** Every single word that appears in the lists. Greetings are left out, because "Ram Ram" is also a name. */
export const VOCABULARY = new Set(LANGUAGES.flatMap((l) => [...TOPICS.filter((topic) => topic !== 'greeting').flatMap((topic) => l[topic]), ...l.weekdays.flat(), ...l.months.flat()]).flatMap((phrase) => normalise(phrase.replaceAll('*', '')).split(' ')));

/** One pattern per weekday (Sunday first) and per month (January first). */
export const weekdayPatterns = en.weekdays.map((_, i) => wordPattern(LANGUAGES.flatMap((l) => l.weekdays[i]!)));
export const monthPatterns = en.months.map((_, i) => wordPattern(LANGUAGES.flatMap((l) => l.months[i]!)));
export const pattern = (topic: Topic) => patterns[topic];

/** Does the text contain a phrase of this topic? `text` must come from normalise(). */
export const has = (text: ReturnType<typeof normalise>, topic: Topic) => text.search(patterns[topic]) >= 0;

/** The text without the phrases of this topic. */
export const without = (text: string, topic: Topic) => text.replace(patterns[topic], ' ').replace(/ +/g, ' ').trim();

/** Is the message nothing but phrases of this topic? */
export const isOnly = (text: string, ...topics: Topic[]) => text !== '' && topics.reduce(without, text).replace(/[| ]/g, '') === '';

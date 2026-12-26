import { clean, normalise, wordPattern } from './text';
import { VOCABULARY } from './words';

export const LANGUAGES = ['en', 'hinglish', 'hi', 'ta'] as const;
export type Language = (typeof LANGUAGES)[number];

// Common words that show which language somebody writes. Words that everybody uses ("ok", "stop", "address") are left out.
const HINGLISH = wordPattern(
  ('haan nahi hai hoon hun ko ka ki ke se mein par pe mat kal parso aaj subah shaam dopahar raat karo kar kardo karna do dijiye dena bhej bhejo bhejna aana aao aa jao wapas chahiye mujhe mera meri mere main maine tha thi ' +
    'theek sahi galat pata ghar kya kab kaun kahan kitna aap tum bhai yeh ye woh wo lekin magar paise paisa bilkul zaroor pakka accha acha shukriya dhanyavad namaste ji abhi baad pehle kisi koi kuch sab band baje lunga lungi dunga dungi raha rahe wala waala yaar thoda kabhi baat chalega').split(' '),
);
const TAMIL_LATIN = wordPattern(
  ('naalai marunaal kaalai maalai saayangalam madhiyam vendam illai aama aamaam aamam seri vaanga vanga anuppunga anupp* pannunga pannu* panren panr* pannala panna enakku enaku naan neenga idhu ithu venum vendum nandri vanakkam innaikku indru eppo enga ' +
    'thappu thappana mugavari veedu pakkathula pakathula arugil kitta kandippa irukku iruku illainga pesanum pesa varunga kudunga kuraichu korachu thallupadi la than dhaan romba konjam appuram mattum sariyilla* muttal* poda* pongada*').split(' '),
);
const ENGLISH = wordPattern(
  ('the is are was my your you i im it its this that and but not dont didnt can could would will please want need have has tomorrow today morning evening afternoon yes no deliver delivery bring come send pay return order ordered cancel why what when where ' +
    'who how thanks thank sorry wrong correct right near monday tuesday wednesday thursday friday saturday sunday after before stop me to of for with there at on fine sure').split(' '),
);
// English words that look like Hindi or Tamil ones: "let us do it", "earlier than that", "the main gate".
const LOOKALIKES = /^(?:do|than|main|par|la|me)$/;
const count = (text: string, words: RegExp) => [...text.matchAll(words)].length;

/**
 * The language of a message, or null when it does not show one. "ok", "STOP", digits and names keep the current language.
 * Tamil in Latin letters is answered in Tamil.
 */
export function detectLanguage(message: string, current: Language | null): Language | null {
  const text = clean(message);
  if (/[\u0b80-\u0bff]/.test(text)) return 'ta';
  if (/[\u0900-\u097f]/.test(text)) return 'hi';
  const words = normalise(message).replace(/ ?\| ?/g, ' ');
  const english = count(words, ENGLISH);
  // In a message with several English words, a lookalike alone says nothing about the language.
  const others = english >= 2 ? words.split(' ').filter((word) => !LOOKALIKES.test(word)).join(' ') : words;
  const [hinglish, tamil] = [count(others, HINGLISH), count(others, TAMIL_LATIN)];
  if (tamil > 0 && tamil >= hinglish) return 'ta';
  if (hinglish > 0) return 'hinglish';
  // "yes", "no thanks" and "STOP" are used in every language, so one English word does not end a Hindi chat.
  if (english >= (current && current !== 'en' ? 2 : 1)) return 'en';
  return null;
}

/** Is this an ordinary word from our lists, and so certainly not somebody's name? */
export const isKnownWord = (word: string) => VOCABULARY.has(normalise(word)) || [HINGLISH, TAMIL_LATIN, ENGLISH].some((words) => normalise(word).search(words) === 0);

export const asLanguage = (value: string | null | undefined): Language | null => LANGUAGES.find((l) => l === value) ?? null;

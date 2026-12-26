import type { Ndr } from '../../tms/types';
import { CITY_NAMES } from '../address';
import { isKnownWord } from '../language';
import { clean } from '../text';

const RELATIVE = 'brother|sister|mother|father|mom|dad|wife|husband|son|daughter|friend|uncle|aunty?|cousin|neighbour|neighbor|colleague|bhai|bhaiya|behen|mummy|papa|beta|beti|pati|patni|dost|chacha|chachi|padosi|भाई|बहन|मम्मी|पापा|बेटा|बेटी|पति|पत्नी|दोस्त|चाचा|चाची|पड़ोसी|அண்ணன்|தம்பி|அக்கா|தங்கை|அம்மா|அப்பா|மனைவி|கணவர்|மகன்|மகள்|நண்பர்';
const AFTER_RELATIVE = new RegExp(`(?<![\\p{L}\\p{M}])((?:${RELATIVE})\\s+)([\\p{L}\\p{M}]+)`, 'giu');
const BEFORE_TITLE = /([\p{L}\p{M}]+)(?=\s+(?:ji|sir|madam|bhai|bhaiya|uncle|aunty?|जी|भाई|சார்|மேடம்)(?![\p{L}\p{M}]))/giu;

const POSSESSIVE = /^(?:मेर[ेाी]|हमार[ेाी]|आपक[ेाी]|अपन[ेाी]|உங்கள்|என்|எங்கள்)$/;

/**
 * Removes personal data before a text leaves our system: the free AI plans may use it for training. We know the customer's
 * own name and address. Other names are guessed: a capital letter, a relative or a title, next to a word we do not know.
 */
export function maskForLlm(text: string, customer: Ndr['customer'], address: Ndr['address']): string {
  let masked = clean(text)
    .replace(/\S+@\S+/g, '[email]')
    .replace(/(?<!\d)\+?\d[\d -]{4,}\d(?!\d)/g, '[number]') // phones, pincodes, order numbers. "28-12" and "10" stay
    .replace(/\b([Mm]y name is|I am|I'm|[Tt]his is|[Mm]era naam|[Mm]ain)\s+\p{Lu}\p{L}+/gu, '$1 [name]')
    .replace(/((?:मेरा नाम|என் பெயர்)\s+)\S+/gu, '$1[name]');
  const known: [string | null | undefined, string][] = [
    [customer.name, '[name]'], [address.line1, '[address]'], [address.landmark, '[address]'], [address.city, '[city]'], [Object.keys(CITY_NAMES).join(','), '[city]'],
  ];
  for (const [value, label] of known) {
    for (const word of (value ?? '').split(/[\s,]+/).filter((w) => w.length >= 3 && w !== 'new')) {
      masked = masked.replace(new RegExp(`(?<![\\p{L}\\p{M}\\p{N}\\[])${word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\p{L}\\p{M}\\p{N}\\]])`, 'giu'), label);
    }
  }
  const unknown = (word: string) => (isKnownWord(word) || POSSESSIVE.test(word) ? word : '[name]');
  return masked
    .replace(AFTER_RELATIVE, (_, relative: string, word: string) => relative + unknown(word))
    .replace(BEFORE_TITLE, unknown)
    // At the start of a sentence every word has a capital letter, so there it must also be followed by "will", "ko", ...
    .replace(/(^|[.!?\n] *)(\p{Lu}\p{Ll}{2,})(?= (?:will|is|can|has|ko|se|ka|ke|ki|lega|legi)(?!\p{L}))/gu, (_, start: string, word: string) => start + unknown(word))
    .replace(/(?<=[^.!?\n\s[] +)\p{Lu}\p{Ll}{2,}(?![\p{L}\]])/gu, unknown);
}

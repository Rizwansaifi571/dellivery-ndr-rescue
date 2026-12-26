import type { Ndr } from '../../tms/types';
import { clean } from '../text';

/** Removes personal data before a text leaves our system: the free LLM plans may use it for training. */
export function maskForLlm(text: string, customer: Ndr['customer'], address: Ndr['address']): string {
  let masked = clean(text)
    .replace(/\S+@\S+/g, '[email]')
    .replace(/(?<!\d)\+?\d[\d -]{4,}\d(?!\d)/g, '[number]') // phones, pincodes, order numbers. "28-12" and "10" stay
    .replace(/\b([Mm]y name is|I am|I'm|[Tt]his is|[Mm]era naam|[Mm]ain)\s+\p{Lu}\p{L}+/gu, '$1 [name]')
    .replace(/((?:मेरा नाम|என் பெயர்)\s+)\S+/gu, '$1[name]');
  const known: [string | null | undefined, string][] = [[customer.name, '[name]'], [address.line1, '[address]'], [address.landmark, '[address]']];
  for (const [value, label] of known) {
    for (const word of (value ?? '').split(/[\s,]+/).filter((w) => w.length >= 3)) {
      masked = masked.replace(new RegExp(`(?<![\\p{L}\\p{N}])${word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\p{L}\\p{N}])`, 'giu'), label);
    }
  }
  return masked;
}

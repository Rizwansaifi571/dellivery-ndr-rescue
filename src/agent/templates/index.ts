import { addDays } from '../../rules/dates';
import type { Slot } from '../../tms/types';
import type { Language } from '../language';
import { en } from './en';
import { hi } from './hi';
import { hinglish } from './hinglish';
import { ta } from './ta';
import type { LanguagePack, TemplateKey } from './types';

export type { TemplateKey };
export const PACKS: Record<Language, LanguagePack> = { en, hinglish, hi, ta };

/** A message to send, before it is put into the customer's language. */
export interface Reply {
  key: TemplateKey;
  day?: string; // YYYY-MM-DD
  slot?: Slot;
  line1?: string;
  landmark?: string;
  pincode?: string;
  note?: string;
}

/** Fills a template. Customer text is inserted as it is and never read as a template. */
export function render(reply: Reply, language: Language, order: { brand: string; item: string }, today: string, tone: 'friendly' | 'formal' = 'friendly'): string {
  const pack = PACKS[language];
  const values: Record<string, string | undefined> = {
    ...order,
    greeting: pack.greeting[tone],
    day: reply.day && dayName(reply.day, pack, today),
    slot: reply.slot && pack.slots[reply.slot],
    line1: reply.line1,
    landmark: reply.landmark,
    pincode: reply.pincode,
    note: reply.note,
  };
  const template = (tone === 'formal' && pack.formal[reply.key]) || pack.templates[reply.key];
  const text = template.replace(/\{(\w+)\}/g, (_, name: string) => values[name] ?? '');
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** "tomorrow, Wednesday 30 Dec": both, so that a misunderstanding is easy to see. */
function dayName(date: string, pack: LanguagePack, today: string): string {
  const d = new Date(`${date}T00:00:00Z`);
  const exact = `${pack.days[d.getUTCDay()]} ${d.getUTCDate()} ${pack.months[d.getUTCMonth()]}`;
  const near = pack.relative.find((_, i) => addDays(today, i) === date);
  return near ? `${near}, ${exact}` : exact;
}

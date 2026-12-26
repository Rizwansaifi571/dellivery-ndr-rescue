import { type BrandSettings, DEFAULT_SETTINGS, replyLanguage } from '../brands';
import type { Ndr } from '../tms/types';
import { type AgentState, newState } from './state';
import { type Language, asLanguage } from './language';
import { type TemplateKey, render } from './templates';

/** Questions that only make sense if the agent may act on the answer. Otherwise the general opening is used. */
const NEEDS = { ADDRESS_ISSUE: 'address', COD_NOT_READY: 'prepaid' } as const;

const OPENINGS: Record<string, TemplateKey> = {
  CUSTOMER_NOT_REACHABLE: 'opening_unreachable',
  ADDRESS_ISSUE: 'opening_address',
  FUTURE_DELIVERY_REQUESTED: 'opening_future',
  CUSTOMER_REFUSED: 'opening_refused',
  COD_NOT_READY: 'opening_cash',
};

/** The usual language of the customers in each city of the pilot data. Cities where that is English are left out. */
const CITY_LANGUAGE: Record<string, Language> = {
  Chennai: 'ta', Coimbatore: 'ta', Mumbai: 'hi', Delhi: 'hi', Jaipur: 'hi', Lucknow: 'hi', Patna: 'hi',
};

/** The first message. The courier's remark is ignored, because in the data it often contradicts the reason code. */
export function openingText(ndr: Pick<Ndr, 'brand' | 'items' | 'reason_code' | 'customer' | 'address'>, settings: BrandSettings = DEFAULT_SETTINGS): { text: string; language: Language; state: AgentState } {
  const order = { brand: ndr.brand, item: itemName(ndr) };
  const known = asLanguage(ndr.customer.preferred_language);
  const language = replyLanguage(settings, known);
  const needed = NEEDS[ndr.reason_code as keyof typeof NEEDS];
  const reason = needed && !settings.actions.includes(needed) ? 'OTHER' : ndr.reason_code;
  const state = newState(reason);
  const opening = render({ key: OPENINGS[reason] ?? 'opening_unknown' }, language, order, '', settings.tone);
  if (known) return { text: opening, language, state };
  // We do not know the language: English, plus one line that invites the likely one.
  const local = CITY_LANGUAGE[ndr.address.city ?? ''];
  const invite = local && local !== language && settings.languages.includes(local) ? `\n${render({ key: 'local_line' }, local, order, '')}` : '';
  return { text: opening + invite, language, state };
}

export const itemName = (ndr: Pick<Ndr, 'items'>) => ndr.items[0]?.name ?? 'order';

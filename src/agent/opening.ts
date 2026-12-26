import type { Ndr } from '../tms/types';
import { type Language, asLanguage } from './language';
import { type TemplateKey, render } from './templates';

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
export function openingText(ndr: Pick<Ndr, 'brand' | 'items' | 'reason_code' | 'customer' | 'address'>): { text: string; language: Language } {
  const order = { brand: ndr.brand, item: itemName(ndr) };
  const known = asLanguage(ndr.customer.preferred_language);
  const opening = render({ key: OPENINGS[ndr.reason_code] ?? 'opening_unknown' }, known ?? 'en', order, '');
  if (known) return { text: opening, language: known };
  // We do not know the language: English, plus one line that invites the likely one.
  const local = CITY_LANGUAGE[ndr.address.city ?? ''];
  return { text: local ? `${opening}\n${render({ key: 'local_line' }, local, order, '')}` : opening, language: 'en' };
}

export const itemName = (ndr: Pick<Ndr, 'items'>) => ndr.items[0]?.name ?? 'order';

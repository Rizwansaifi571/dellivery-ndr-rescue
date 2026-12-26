/** Words for codes, shared by the server and the pages. */

export const REASONS: Record<string, string> = {
  CUSTOMER_NOT_REACHABLE: 'Not reachable',
  ADDRESS_ISSUE: 'Address problem',
  FUTURE_DELIVERY_REQUESTED: 'Asked for later',
  CUSTOMER_REFUSED: 'Refused',
  COD_NOT_READY: 'Cash not ready',
};
export const LANGUAGE_NAMES: Record<string, string> = { en: 'English', hinglish: 'Hinglish', hi: 'Hindi', ta: 'Tamil' };
export const TONES: Record<string, [name: string, example: string]> = {
  friendly: ['Friendly', '"Hi! ..." and "Confirmed! We will deliver tomorrow."'],
  formal: ['Formal', '"Dear customer, ..." and "Your delivery is confirmed for tomorrow."'],
};
export const SOURCE_NAMES = { pilot: 'Pilot', demo: 'Demo', test_hook: 'Test hook', simulated: 'Simulated' } as const;

export const STATUSES = {
  waiting: 'No reply yet',
  talking: 'Talking',
  with_person: 'With a person',
  resolved: 'Resolved',
  opted_out: 'Opted out',
  closed: 'Replaced by a newer chat',
} as const;
export type Status = keyof typeof STATUSES;

export const ACTIONS: Record<string, string> = {
  reattempt: 'Re-attempt', address: 'Address fix', prepaid: 'Switch to prepaid', rto: 'Return (RTO)', opt_out: 'Opt-out',
};
export const TMS_STATUSES: Record<string, string> = { NDR: 'Failed delivery, open', REATTEMPT_SCHEDULED: 'Re-attempt scheduled', RTO_CONFIRMED: 'Return confirmed' };
export const PAYMENT_MODES: Record<string, string> = { COD: 'Cash on delivery', PREPAID_PENDING: 'Prepaid, link sent', PREPAID: 'Prepaid' };

export const wordsFor = (code: string) => code.charAt(0).toUpperCase() + code.slice(1).toLowerCase().replaceAll('_', ' ');

/** "Tue 29 Dec, evening" */
export function slotText(slot: { date: string; slot: string }): string {
  const day = new Date(`${slot.date}T00:00:00Z`);
  if (Number.isNaN(day.getTime())) return `${slot.date} ${slot.slot}`;
  return `${day.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' })}, ${slot.slot}`;
}

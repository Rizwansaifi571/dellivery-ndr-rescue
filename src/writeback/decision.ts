import type { WriteEndpoint } from '../tms/client';
import type { Shipment, Slot } from '../tms/types';

/** One thing the customer has confirmed. */
export type Decision =
  | { action: 'reattempt'; date: string; slot: Slot; note?: string }
  | { action: 'address'; line1: string; landmark: string | null; pincode: string; city?: string }
  | { action: 'prepaid' }
  | { action: 'rto'; reason: string }
  | { action: 'opt_out' };
export type Action = Decision['action'];

export const ENDPOINTS: Record<Action, WriteEndpoint> = {
  reattempt: 'reattempt', address: 'address', prepaid: 'payment-mode', rto: 'rto', opt_out: 'opt-out',
};

/** Decisions in the same group replace each other: a new slot replaces the old one, and an RTO replaces a slot. */
export const GROUPS: Record<Action, Action[]> = {
  reattempt: ['reattempt', 'rto'], rto: ['reattempt', 'rto'], address: ['address'], prepaid: ['prepaid'], opt_out: ['opt_out'],
};

/** The exact JSON sent to the TMS. */
export function buildBody(decision: Decision): string {
  switch (decision.action) {
    case 'reattempt': return JSON.stringify({ date: decision.date, slot: decision.slot, ...(decision.note ? { note: tidy(decision.note) } : {}) });
    case 'address': return JSON.stringify({
      line1: tidy(decision.line1),
      // The TMS clears a landmark that is left out, which is right when the customer gave none.
      ...(decision.landmark ? { landmark: tidy(decision.landmark) } : {}),
      ...(decision.city ? { city: tidy(decision.city) } : {}),
      pincode: decision.pincode,
    });
    case 'prepaid': return JSON.stringify({ mode: 'prepaid' });
    case 'rto': return JSON.stringify({ reason: decision.reason });
    case 'opt_out': return '{}';
  }
}

/** Does the shipment show this decision? A 200 alone is not proof, because a reused key returns an old answer. */
export function hasLanded(shipment: Shipment, awb: string, action: Action, body: string): boolean {
  if (shipment.awb !== awb) return false;
  const wanted = JSON.parse(body);
  switch (action) {
    case 'reattempt':
      return shipment.status === 'REATTEMPT_SCHEDULED' && shipment.next_attempt?.date === wanted.date && shipment.next_attempt?.slot === wanted.slot;
    case 'address':
      return (
        tidy(shipment.address?.line1) === wanted.line1 &&
        tidy(shipment.address?.landmark) === (wanted.landmark ?? '') &&
        shipment.address?.pincode === wanted.pincode
      );
    case 'prepaid': return shipment.payment_mode === 'PREPAID_PENDING' && Boolean(shipment.payment_link);
    case 'rto': return shipment.status === 'RTO_CONFIRMED';
    case 'opt_out': return shipment.opted_out === true;
  }
}

/** Would both writes leave the shipment in the same state? A different note alone is no reason to book twice. */
export function sameOutcome(a: { action: Action; body: string }, b: { action: Action; body: string }): boolean {
  if (a.action !== b.action) return false;
  if (a.action !== 'reattempt' && a.action !== 'address') return true;
  const [x, y] = [JSON.parse(a.body), JSON.parse(b.body)];
  return ['date', 'slot', 'line1', 'landmark', 'pincode'].every((field) => x[field] === y[field]);
}

const tidy = (text: string | null | undefined) => (text ?? '').trim().replace(/\s+/g, ' ');

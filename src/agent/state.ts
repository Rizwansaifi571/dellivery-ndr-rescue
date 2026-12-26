import type { DeliverySlot } from '../rules/dates';
import type { Slot } from '../tms/types';
import type { Action, Decision } from '../writeback/decision';
import type { AddressField } from './address';

/** What we remember between messages. Stored as JSON in conversations.agent_state. */
export interface AgentState {
  // What the customer wants so far. Collected over several messages, written only after a yes.
  day: string | null;
  slot: Slot | null;
  anytime: boolean;
  address: {
    active: boolean;
    line1?: string;
    landmark?: string | null; // null: the customer said there is none
    pincode?: string;
    city?: string;
    badPincode?: string;
    problem?: 'NOT_SIX_DIGITS' | 'NOT_SERVICEABLE';
  };
  prepaid: boolean;
  returnIt: boolean;

  /** The exact decision we last summarised. Only a yes to this can become a write. */
  pending: Decision | null;
  /** The question that is open. */
  asked: AddressField | 'want' | 'slot' | 'offer_slot' | 'confirm' | null;

  booked: DeliverySlot | null;
  lastDone: Action | null;
  /** A write whose result we do not know yet. */
  unsettled: Decision | null;
  confused: number; // messages in a row that we did not understand
  closedPolitely: boolean; // the one closing after abuse was sent
  wrongPerson: boolean;

  // Added later, so they are missing in older conversations.
  notDay?: string | null; // ruled out by the customer: "not in the morning, any other time"
  notSlot?: Slot | null;
  note?: string | null; // for the delivery person
  received?: boolean; // the customer says the parcel is already there
}

export const newState = (reason: string): AgentState => ({
  day: null, slot: null, anytime: false, address: { active: false }, prepaid: false, returnIt: false,
  pending: null, asked: reason === 'CUSTOMER_REFUSED' ? 'want' : reason === 'ADDRESS_ISSUE' ? 'line1' : 'slot',
  booked: null, lastDone: null, unsettled: null, confused: 0, closedPolitely: false, wrongPerson: false,
});

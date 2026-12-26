import type { Queryable } from '../db/db';
import { tokenRs } from './metrics';
import { ACTIONS, REASONS, slotText, wordsFor } from './labels';

export interface TimelineEntry {
  id: number;
  from: 'tms' | 'app';
  type: string;
  text: string;
  detail: string | null;
  at: string;
}

const WHY_A_PERSON: Record<string, string> = {
  no_reply: 'No reply after the reminder',
  message_after_opt_out: 'Customer wrote again after opting out',
  message_for_person: 'New message while a person has the chat',
  abuse_close: 'Customer is upset',
  wrong_person: 'Wrong person reached',
  already_received: 'Customer says the parcel already arrived',
  note_late: 'New delivery note after the booking. Please tell the courier',
  call_missed: 'The call was not answered',
  call_ended: 'The call ended without a result',
  handover: 'Customer asked for a person, or was not understood',
  not_allowed: 'Customer wants something that this brand leaves to a person',
  no_slots: 'No slot can be booked',
  rejected: 'The TMS refused the request',
};

/** Our events and those of the TMS for one shipment, in time order. */
export async function shipmentTimeline(db: Queryable, tenantId: number, awb: string, usdInr: number): Promise<TimelineEntry[]> {
  const rows = await db.query(
    `select * from (select id::int as id, source, type, detail, occurred_at from events where tenant_id = $1 and awb = $2
                    order by occurred_at desc, id desc limit 300) latest order by occurred_at, id`,
    [tenantId, awb],
  );
  return rows.map((e) => ({ id: e.id, from: e.source, type: e.type, at: e.occurred_at.toISOString(), ...(e.source === 'tms' ? describeTms(e.type, e.detail) : describeOurs(e.type, e.detail, usdInr)) }));
}

type Words = Pick<TimelineEntry, 'text' | 'detail'>;

function describeTms(type: string, { detail }: { detail?: string | null }): Words {
  switch (type) {
    case 'DELIVERY_FAILED': return { text: 'Delivery attempt failed', detail: REASONS[detail ?? ''] ?? detail ?? null };
    case 'REATTEMPT_SCHEDULED': {
      const [, date, slot, note] = /^(\S+) (\w+)(?:: (.*))?$/s.exec(detail ?? '') ?? [];
      return { text: 'Re-attempt scheduled', detail: date && slot ? `${slotText({ date, slot })}${note ? `. Note: ${note}` : ''}` : (detail ?? null) };
    }
    case 'ADDRESS_UPDATED': return { text: 'Address updated', detail: detail ?? null };
    case 'PAYMENT_LINK_SENT': return { text: 'Payment link sent to the customer', detail: null };
    case 'RTO_CONFIRMED': return { text: 'Return to seller confirmed', detail: detail ?? null };
    case 'CUSTOMER_OPTED_OUT': return { text: 'Customer opted out', detail: null };
    default: return { text: wordsFor(type), detail: detail ?? null };
  }
}

function describeOurs(type: string, d: Record<string, any>, usdInr: number): Words {
  const action = ACTIONS[d.action] ?? '';
  const by = d.by ?? 'A person';
  switch (type) {
    case 'ndr_imported': return { text: 'Failed delivery received from the TMS', detail: REASONS[d.reason_code] ?? d.reason_code ?? null };
    case 'conversation_started': return { text: 'Agent opened the chat', detail: null };
    case 'contact_blocked': return { text: 'Not contacted', detail: 'The customer opted out earlier' };
    case 'customer_message': return { text: 'Customer wrote', detail: null };
    case 'agent_reply': return { text: 'Agent replied', detail: null };
    case 'ai_read': {
      const cost = `${d.provider === 'groq' ? 'Groq' : 'Gemini'}, ₹${tokenRs(d.provider, d.inputTokens, d.outputTokens, usdInr).toFixed(3)}`;
      return { text: d.helped ? 'AI helped to read an unclear message' : 'AI was asked, but was not sure either', detail: `${d.helped ? `Read as: ${wordsFor(d.intent)}. ` : ''}${cost}` };
    }
    case 'reminder_sent': return { text: 'Agent sent the one reminder', detail: null };
    case 'call_started': return { text: 'Browser call started, ringing', detail: 'Stands in for a phone provider. No phone was dialled' };
    case 'call_answered': return { text: 'Customer took the browser call', detail: null };
    case 'call_missed': return { text: 'Browser call not answered', detail: null };
    case 'call_ended': return { text: 'Browser call ended', detail: null };
    case 'needs_human': return { text: 'Needs a person', detail: WHY_A_PERSON[d.reason] ?? wordsFor(String(d.reason ?? '')) };
    case 'human_took_over': return { text: `${by} took over the chat`, detail: 'The agent is silent now' };
    case 'human_handed_back': return { text: `${by} handed the chat back to the agent`, detail: null };
    case 'human_reply': return { text: `${by} replied`, detail: null };
    case 'human_handled': return { text: `${by} marked this as handled`, detail: null };
    case 'decision_saved': return { text: `${action}: ${d.by ? `decided by ${d.by}` : 'confirmed by the customer'}`, detail: null };
    case 'write_sent': return { text: `${action}: sent to the TMS`, detail: d.attempt > 1 ? `Try ${d.attempt}, with the same key` : null };
    case 'write_confirmed': return { text: `${action}: accepted by the TMS`, detail: null };
    case 'write_confirmed_by_reading': return { text: `${action}: found in the TMS`, detail: 'The response was lost, so we read the shipment instead of sending twice' };
    case 'write_not_needed': return { text: `${action}: already done, nothing sent`, detail: null };
    case 'write_rejected': return { text: `${action}: refused`, detail: d.code ? wordsFor(d.code) : null };
    case 'write_unknown': return { text: `${action}: result not known yet`, detail: 'The background job will finish it' };
    case 'write_blocked': return { text: `${action}: blocked`, detail: 'The customer opted out' };
    default: return { text: wordsFor(type), detail: null };
  }
}

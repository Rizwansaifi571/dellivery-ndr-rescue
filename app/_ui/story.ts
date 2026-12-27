import type { TimelineEntry } from '@/src/console/timeline';

/** What the timeline says about one shipment, for the ticket. Pure, so that it is easy to test. */

const WEEKDAYS: Record<string, string> = { Mon: 'Monday', Tue: 'Tuesday', Wed: 'Wednesday', Thu: 'Thursday', Fri: 'Friday', Sat: 'Saturday', Sun: 'Sunday' };
const MONTHS: Record<string, string> = {
  Jan: 'January', Feb: 'February', Mar: 'March', Apr: 'April', May: 'May', Jun: 'June', Jul: 'July', Aug: 'August', Sept: 'September', Sep: 'September', Oct: 'October', Nov: 'November', Dec: 'December',
};

/** "Tue 29 Dec, evening" becomes its parts. Null if the TMS sent something else. */
export function slotParts(slot: string): { weekday: string; date: string; time: string } | null {
  const [, day, number, month, time] = /^(\w{3}) (\d{1,2}) (\w{3,4}), (.+)$/.exec(slot) ?? [];
  if (!day || !WEEKDAYS[day] || !month || !MONTHS[month]) return null;
  return { weekday: WEEKDAYS[day], date: `${number} ${MONTHS[month]}`, time: time! };
}

/** Every slot that the TMS has confirmed, oldest first. */
const bookedSlots = (timeline: TimelineEntry[]) =>
  timeline.filter((e) => e.from === 'tms' && e.type === 'REATTEMPT_SCHEDULED').map((e) => (e.detail ?? '').split('. Note: ')[0]!);

/** The confirmed slot before the current one, if the customer changed the booking. */
export const earlierSlot = (timeline: TimelineEntry[], now: string) => bookedSlots(timeline).findLast((slot) => slot !== now) ?? null;

/** True only if the TMS itself lists this booking exactly once. */
export const bookedOnce = (timeline: TimelineEntry[], now: string) => bookedSlots(timeline).filter((slot) => slot === now).length === 1;

export const lastOf = (timeline: TimelineEntry[], from: 'tms' | 'app', type: string) => timeline.findLast((e) => e.from === from && e.type === type);

/** Why the last delivery failed, in the words of the timeline. */
export const failureReason = (timeline: TimelineEntry[]) => (lastOf(timeline, 'tms', 'DELIVERY_FAILED') ?? lastOf(timeline, 'app', 'ndr_imported'))?.detail ?? null;

/** Did a chat go to a person, who has not finished with it yet? */
export function withPerson(timeline: TimelineEntry[]): boolean {
  const last = timeline.findLast((e) => ['needs_human', 'human_took_over', 'human_handed_back', 'human_handled'].includes(e.type));
  return last?.type === 'needs_human' || last?.type === 'human_took_over';
}

const DETAILS = new Set(['agent_reply', 'customer_message', 'conversation_started', 'write_sent', 'ai_read', 'ndr_imported']);
/** The last few things that changed something, newest first. Single messages are in the chat anyway. */
export const highlights = (timeline: TimelineEntry[], count: number) => timeline.filter((e) => !DETAILS.has(e.type)).slice(-count).reverse();

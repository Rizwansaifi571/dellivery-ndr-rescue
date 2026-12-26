import { SLOTS, type Slot } from '../tms/types';

export type Cutoffs = Record<Slot, string>; // IST "HH:MM"
export interface DeliverySlot {
  date: string; // YYYY-MM-DD in India
  slot: Slot;
}
export type SlotProblem = 'BAD_DATE' | 'BAD_SLOT' | 'PAST_DATE' | 'TOO_FAR' | 'SUNDAY' | 'SLOT_PASSED';
export type SlotCheck = { ok: true } | { ok: false; problem: SlotProblem; suggestion: DeliverySlot | null };

export const MAX_DAYS_AHEAD = 3;
// India has one time zone and no daylight saving, so a fixed offset is exact.
const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;

/** The clock on the wall in India, whatever time zone the server is in. */
export function istNow(now: Date): { date: string; time: string } {
  const iso = new Date(now.getTime() + IST_OFFSET_MS).toISOString();
  return { date: iso.slice(0, 10), time: iso.slice(11, 16) };
}

export function addDays(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

export const isSunday = (date: string) => new Date(`${date}T00:00:00Z`).getUTCDay() === 0;

/** Every date and slot we may book right now, earliest first. */
export function availableSlots(now: Date, cutoffs: Cutoffs): DeliverySlot[] {
  const today = istNow(now);
  const days = Array.from({ length: MAX_DAYS_AHEAD + 1 }, (_, i) => addDays(today.date, i)).filter((d) => !isSunday(d));
  return days.flatMap((date) =>
    // The TMS accepts "this morning" in the evening, so we have to check the time ourselves.
    SLOTS.filter((slot) => date !== today.date || today.time < cutoffs[slot]).map((slot) => ({ date, slot })),
  );
}

/** Checks a requested slot. If it cannot be booked, suggests the next valid day, or the last one if there is none after. */
export function checkSlot(wanted: { date: string; slot: string }, now: Date, cutoffs: Cutoffs): SlotCheck {
  const slot = SLOTS.find((s) => s === wanted.slot);
  const available = availableSlots(now, cutoffs);
  const sameSlot = slot ? available.filter((a) => a.slot === slot) : available;
  const fail = (problem: SlotProblem): SlotCheck => ({
    ok: false,
    problem,
    suggestion: (isRealDate(wanted.date) ? sameSlot.find((a) => a.date >= wanted.date) ?? sameSlot.at(-1) : sameSlot[0]) ?? null,
  });

  const today = istNow(now).date;
  if (!isRealDate(wanted.date)) return fail('BAD_DATE');
  if (!slot) return fail('BAD_SLOT');
  if (wanted.date < today) return fail('PAST_DATE');
  if (wanted.date > addDays(today, MAX_DAYS_AHEAD)) return fail('TOO_FAR');
  if (isSunday(wanted.date)) return fail('SUNDAY');
  if (!sameSlot.some((a) => a.date === wanted.date)) return fail('SLOT_PASSED');
  return { ok: true };
}

function isRealDate(date: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return false;
  const d = new Date(`${date}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().startsWith(date); // rejects 30 February
}

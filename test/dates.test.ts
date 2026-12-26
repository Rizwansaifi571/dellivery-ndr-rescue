import { describe, expect, it } from 'vitest';
import { addDays, availableSlots, checkSlot, istNow } from '../src/rules/dates';

const cutoffs = { morning: '09:00', afternoon: '13:00', evening: '17:00' };
const ist = (text: string) => new Date(`${text}:00+05:30`);
const days = (now: Date) => [...new Set(availableSlots(now, cutoffs).map((s) => s.date))];

describe('delivery days (1 January 2027 is a Friday)', () => {
  it('Friday: today, Saturday, Monday', () => expect(days(ist('2027-01-01T08:00'))).toEqual(['2027-01-01', '2027-01-02', '2027-01-04']));
  it('Saturday: today, Monday, Tuesday', () => expect(days(ist('2027-01-02T08:00'))).toEqual(['2027-01-02', '2027-01-04', '2027-01-05']));
  it('Sunday: Monday to Wednesday', () => expect(days(ist('2027-01-03T08:00'))).toEqual(['2027-01-04', '2027-01-05', '2027-01-06']));

  it('changes day at IST midnight while UTC is still on the previous day', () => {
    const before = new Date('2027-01-02T18:29:59Z');
    const after = new Date('2027-01-02T18:30:00Z');
    expect(istNow(before)).toEqual({ date: '2027-01-02', time: '23:59' });
    expect(istNow(after)).toEqual({ date: '2027-01-03', time: '00:00' });
    const wednesday = { date: '2027-01-06', slot: 'morning' };
    expect(checkSlot(wednesday, before, cutoffs)).toMatchObject({ ok: false, problem: 'TOO_FAR' });
    expect(checkSlot(wednesday, after, cutoffs)).toEqual({ ok: true });
  });

  it('adds days across a year end', () => expect(addDays('2026-12-31', 1)).toBe('2027-01-01'));
});

describe('checkSlot', () => {
  const saturday = ist('2027-01-02T11:00');
  it.each([
    ['yesterday', '2027-01-01', 'evening', 'PAST_DATE', { date: '2027-01-02', slot: 'evening' }],
    ['a Sunday', '2027-01-03', 'morning', 'SUNDAY', { date: '2027-01-04', slot: 'morning' }],
    ['4 days ahead', '2027-01-06', 'evening', 'TOO_FAR', { date: '2027-01-05', slot: 'evening' }],
    ['a slot that has passed', '2027-01-02', 'morning', 'SLOT_PASSED', { date: '2027-01-04', slot: 'morning' }],
    ['an unknown slot', '2027-01-04', 'night', 'BAD_SLOT', { date: '2027-01-04', slot: 'morning' }],
    ['a date that does not exist', '2027-02-30', 'morning', 'BAD_DATE', { date: '2027-01-04', slot: 'morning' }],
  ])('refuses %s and suggests a valid one', (_name, date, slot, problem, suggestion) =>
    expect(checkSlot({ date, slot }, saturday, cutoffs)).toEqual({ ok: false, problem, suggestion }));

  it('suggests an earlier day when a Sunday is the last day of the window', () => {
    const thursday = ist('2026-12-31T08:00');
    expect(checkSlot({ date: '2027-01-03', slot: 'morning' }, thursday, cutoffs)).toMatchObject({ suggestion: { date: '2027-01-02', slot: 'morning' } });
  });

  it.each([['morning', '08:59', '09:00'], ['afternoon', '12:59', '13:00'], ['evening', '16:59', '17:00']])(
    'closes same-day %s exactly at the cut-off', (slot, open, closed) => {
      expect(checkSlot({ date: '2027-01-02', slot }, ist(`2027-01-02T${open}`), cutoffs).ok).toBe(true);
      expect(checkSlot({ date: '2027-01-02', slot }, ist(`2027-01-02T${closed}`), cutoffs).ok).toBe(false);
    });
});

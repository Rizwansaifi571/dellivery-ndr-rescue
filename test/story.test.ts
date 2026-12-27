import { describe, expect, it } from 'vitest';
import { bookedOnce, earlierSlot, highlights, slotParts, withPerson } from '../app/_ui/story';
import type { TimelineEntry } from '../src/console/timeline';
import { slotText } from '../src/console/labels';

const entry = (from: 'tms' | 'app', type: string, detail: string | null = null, i = 0): TimelineEntry => ({ id: i, from, type, text: type, detail, at: '2026-12-27T10:00:00Z' });
const booked = (slot: string) => entry('tms', 'REATTEMPT_SCHEDULED', slot);

describe('the booking ticket', () => {
  it('spells out every slot that slotText can write', () => {
    expect(slotParts('Tue 29 Dec, evening')).toEqual({ weekday: 'Tuesday', date: '29 December', time: 'evening' });
    for (let day = 0; day < 366; day++) {
      const date = new Date(Date.UTC(2026, 0, 1 + day)).toISOString().slice(0, 10);
      expect(slotParts(slotText({ date, slot: 'morning' }))?.time).toBe('morning');
    }
    expect(slotParts('soon')).toBeNull();
  });

  it('shows the earlier date only if a confirmed booking was changed', () => {
    const once = [booked('Tue 29 Dec, morning. Note: gate 2')];
    expect(earlierSlot(once, 'Tue 29 Dec, morning')).toBeNull();
    const changed = [...once, booked('Wed 30 Dec, evening')];
    expect(earlierSlot(changed, 'Wed 30 Dec, evening')).toBe('Tue 29 Dec, morning');
    // Asked for, but never confirmed by the TMS.
    expect(earlierSlot([entry('app', 'decision_saved', 'Mon 28 Dec, morning'), ...once], 'Tue 29 Dec, morning')).toBeNull();
  });

  it('says "booked once" only if the TMS lists the booking exactly once', () => {
    const slot = 'Tue 29 Dec, evening';
    expect(bookedOnce([], slot)).toBe(false);
    expect(bookedOnce([booked(slot)], slot)).toBe(true);
    expect(bookedOnce([booked(slot), booked(slot)], slot)).toBe(false);
  });

  it('knows whether a person has the chat', () => {
    const chat = [entry('app', 'needs_human')];
    expect(withPerson([])).toBe(false);
    expect(withPerson(chat)).toBe(true);
    expect(withPerson([...chat, entry('app', 'human_took_over'), entry('tms', 'REATTEMPT_SCHEDULED')])).toBe(true);
    expect(withPerson([...chat, entry('app', 'human_handed_back')])).toBe(false);
    expect(highlights([entry('app', 'agent_reply'), ...chat], 3).map((e) => e.type)).toEqual(['needs_human']);
  });
});

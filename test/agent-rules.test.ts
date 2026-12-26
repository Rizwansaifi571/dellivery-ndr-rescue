import { describe, expect, it } from 'vitest';
import { detectLanguage } from '../src/agent/language';
import { PACKS, render } from '../src/agent/templates';
import { TEMPLATE_KEYS } from '../src/agent/templates/types';
import { understand } from '../src/agent/understand';
import { findWhen } from '../src/agent/when';
import { normalise } from '../src/agent/text';

const TODAY = '2026-12-29'; // a Tuesday
const read = (text: string, asked: 'line1' | 'landmark' | 'pincode' | null = null) => understand(text, { asked, language: 'en' }, TODAY);
const LANGUAGES = ['en', 'hinglish', 'hi', 'ta'] as const;

describe('dates and times', () => {
  it.each([
    ['today evening', 0, 'evening'], ['tomorrow at 10 am', 1, 'morning'], ['day after tomorrow after 6 pm', 2, 'evening'],
    ['main kal ghar pe nahi tha, parso subah aana', 2, 'morning'], ['main kal ghar pe nahi tha parso subah aana', 2, 'morning'],
    ['not tomorrow, day after', 2, null], ['kal shaam 5 baje', 1, 'evening'], ['5 baje', null, 'evening'], ['कल दोपहर', 1, 'afternoon'],
    ['३१ दिसंबर सुबह', 2, 'morning'], ['நாளை மறுநாள் காலை', 2, 'morning'], ['நாளை மறுநாள்', 2, null], ['நாளை', 1, null], ['Friday', 3, null], ['31/12', 2, null],
    ['31 Dec', 2, null], ['1st January', 3, null], ['in 2 days', 2, null], ['next week', 7, null], ['28 Dec', -1, null], ['kal subah nahi, shaam ko', 1, 'evening'], ['Good morning', null, null],
  ])('%s', (text, days, slot) => {
    const when = findWhen(normalise(text), TODAY);
    const expected = days === null ? null : new Date(Date.parse(TODAY) + days * 86_400_000).toISOString().slice(0, 10);
    expect([when.day, when.slot]).toEqual([expected, slot]);
  });
});

describe('yes and no', () => {
  it.each(['yes', 'Haan sahi hai', 'हाँ', 'ஆம்', 'ok', '👍', '👍🏾', 'theek hai', 'ji haan bilkul', 'yes, no problem'])('%s is a yes', (t) => expect(read(t).answer).toBe('yes'));
  it.each(['no', 'sahi nahi hai', 'not correct', 'नहीं', 'सही नहीं है', 'சரியில்லை', 'illa', 'galat hai'])('%s is a no', (t) => expect(read(t).answer).toBe('no'));
  it.each(['haan but shaam ko', 'yes?', 'ok but what is the price', 'yes I will think about it and call you'])('%s is neither', (t) => expect(read(t).answer).toBeNull());
});

describe('opt-out', () => {
  it.each(['STOP', 'stop.', 'please stop', 'stop bhejna band karo', 'stop messaging me', 'do not message me', 'message mat karo', 'मैसेज मत करो', 'மெசேஜ் அனுப்ப வேண்டாம்', 'message anuppa vendam'])(
    '%s', (t) => expect(read(t).intents).toEqual(['opt_out']));
  it.each(['stop wasting my time idiot', 'near the bus stop', 'stop the delivery', 'hello', "don't stop the delivery", 'ok', 'cancel', 'yes'])(
    'not an opt-out: %s', (t) => expect(read(t).intents).not.toContain('opt_out'));
});

describe('addresses', () => {
  it('reads all parts from one message', () => {
    expect(read('It is 14B, Lake View Road, near City Hospital, pincode 560 038').address).toEqual({ line1: '14B, Lake View Road', landmark: 'City Hospital', pincode: '560038' });
  });
  it('keeps a wrong pincode as typed, so that it can be refused', () => expect(read('12 Palm Street, near bus stop, pin 4000').address?.pincode).toBe('4000'));
  it('does not store a phone number', () => expect(JSON.stringify(read('12 Palm Street, 400021, call 98765 01234').address)).not.toMatch(/98765/));
  it('takes the city out of the street', () => expect(read('12 Palm Street, near Church, Bangalore 560038').address).toMatchObject({ line1: '12 Palm Street', city: 'Bengaluru' }));
  it('does not mistake a time for an address', () => expect(read('tomorrow at 5 on the main road').address).toBeNull());
  it('reads a slot next to an address', () => expect(read('7 Hill Road, near Clock Tower, 560038. Deliver tomorrow evening')).toMatchObject({ slot: 'evening', address: { line1: '7 Hill Road' } }));
});

describe('language', () => {
  it.each([
    ['STOP', 'hi', null], ['ok', 'ta', null], ['400021', 'hi', null], ['yes', 'hinglish', null], ['kal shaam ko', 'en', 'hinglish'], ['naalaikku kaalai vaanga', 'en', 'ta'],
    ['कल', 'en', 'hi'], ['நாளை', 'en', 'ta'], ['please come tomorrow', 'ta', 'en'],
    ['Let us do it on the day before New Year', 'en', 'en'], ['can you come earlier than that', 'en', 'en'], ['do din baad', 'en', 'hinglish'],
  ] as const)('%s in a %s chat', (text, current, expected) => expect(detectLanguage(text, current)).toBe(expected));
  it('an address in Latin letters does not change the language', () => {
    expect(understand('12 Palm Street, near Church, 400021', { asked: 'line1', language: 'ta' }, TODAY).language).toBeNull();
  });
});

describe('templates', () => {
  const placeholders = (text: string) => [...text.matchAll(/\{\w+\}/g)].map((m) => m[0]).sort();
  const promise = /discount|refund|free|cashback|₹|छूट|रिफंड|मुफ़्त|தள்ளுபடி|ரீஃபண்ட்|இலவச/i;

  it('exist in every language with the same placeholders', () => {
    for (const key of TEMPLATE_KEYS) for (const language of LANGUAGES) {
      expect(PACKS[language].templates[key], `${key} ${language}`).toBeTruthy();
      expect(new Set(placeholders(PACKS[language].templates[key])), `${key} ${language}`).toEqual(new Set(placeholders(PACKS.en.templates[key])));
    }
  });
  it('mention a discount, refund or free delivery only to refuse it', () => {
    const refusals = { en: 'cannot', hinglish: 'nahi', hi: 'नहीं', ta: 'முடியாது' };
    for (const language of LANGUAGES) for (const key of TEMPLATE_KEYS) {
      if (key === 'no_discount') expect(PACKS[language].templates[key]).toContain(refusals[language]);
      else expect(PACKS[language].templates[key], `${key} ${language}`).not.toMatch(promise);
    }
  });
  it('say "confirmed" only after a write', () => {
    for (const key of TEMPLATE_KEYS.filter((k) => !k.startsWith('done_'))) expect(PACKS.en.templates[key], key).not.toMatch(/confirmed!|^confirmed/i);
  });
  it('do not read customer text as a template', () => {
    const text = render({ key: 'confirm_address', line1: '{brand} $& Road', landmark: 'X', pincode: '400021' }, 'en', { brand: 'B', item: 'I' }, TODAY);
    expect(text).toContain('{brand} $& Road');
  });
  it('match docs/messages.md (update with: npm test -- agent-rules -u)', async () => {
    const example = { day: '2026-12-30', slot: 'evening', line1: '12 Palm Street', landmark: 'City Library', pincode: '400021' } as const;
    const lines = TEMPLATE_KEYS.map((key) =>
      [`## ${key}`, '', ...LANGUAGES.map((l) => `- **${l}:** ${render({ key, ...example }, l, { brand: 'Brand', item: 'Kurta' }, TODAY)}`), ''].join('\n'));
    const intro = '# Every message the agent can send\n\nGenerated from `src/agent/templates/` with example values by `npm test -- agent-rules -u`. Edit the templates, not this file.\n';
    await expect([intro, ...lines].join('\n')).toMatchFileSnapshot('../docs/messages.md');
  });
});

import { type AddressField, type AddressParts, findAddress } from './address';
import { type Language, detectLanguage } from './language';
import { takeNote } from './notes';
import { clean, normalise, withoutBreaks } from './text';
import { type When, findWhen } from './when';
import { has, isOnly, pattern, without } from './words';

/** Everything a message can ask for. A message can contain several. */
export type Intent =
  | 'opt_out' | 'abuse' | 'wrong_person' | 'human' | 'discount' | 'prepaid' | 'not_prepaid' | 'return' | 'not_return' | 'cash' | 'anytime'
  | 'address' | 'address_fine' | 'info' | 'off_topic' | 'injection' | 'greeting' | 'thanks' | 'change_it' | 'received' | 'not_received';

/** What a message says, as plain data. Nothing here decides what happens next. */
export interface Facts extends When {
  language: Language | null;
  intents: Intent[];
  answer: 'yes' | 'no' | null;
  isQuestion: boolean;
  address: AddressParts | null;
  /** For the delivery person, in the customer's own words. */
  note: string | null;
}

const HOUSE = /(?:^| )(?:house|flat|door|ghar|makaan|घर|मकान|फ्लैट|வீட்டு|கதவு) /;

const NO_FACTS: Omit<Facts, 'language'> = { intents: [], answer: null, isQuestion: false, address: null, note: null, day: null, slot: null, notDay: null, notSlot: null };

/** Reads one message. `asked` is the address part we just asked for; `today` is the date in India. */
export function understand(message: string, state: { asked: AddressField | null; language: Language | null }, today: string): Facts {
  const whole = normalise(message);
  const flat = withoutBreaks(whole);
  const language = detectLanguage(message, state.language);

  if (isOptOut(flat)) return { ...NO_FACTS, language, intents: ['opt_out'] };
  if (has(flat, 'injection')) return { ...NO_FACTS, language, intents: ['injection'] };

  const { note, rest: withoutNote } = takeNote(message);
  const found = findAddress(withoutNote, state.asked);
  // "Near the bus stop" or "Chor Bazaar" must not trigger anything, so only the text around the address is read further.
  const text = normalise(found ? found.rest : withoutNote);
  const words = withoutBreaks(text);
  const when = findWhen(text, today);

  const intents: Intent[] = [];
  const add = (intent: Intent, present: boolean) => present && intents.push(intent);
  add('abuse', has(words, 'abuse'));
  add('wrong_person', !found && has(words, 'wrongPerson') && !HOUSE.test(words)); // not "ghar ka number galat hai"
  add('human', has(words, 'human'));
  add('discount', has(words, 'discount'));
  add('not_prepaid', has(words, 'notPrepaid'));
  add('prepaid', has(without(words, 'notPrepaid'), 'prepaid'));
  add('return', has(without(words, 'notReturn'), 'returnIt'));
  add('not_return', has(words, 'notReturn'));
  add('cash', has(words, 'cash'));
  add('anytime', has(words, 'anytime'));
  add('address', has(words, 'addressWrong'));
  add('address_fine', has(words, 'addressFine'));
  add('received', has(without(words, 'notReceived'), 'received') && !message.includes('?'));
  add('not_received', has(words, 'notReceived'));
  add('info', has(words, 'info'));
  add('off_topic', has(words, 'offTopic'));
  add('greeting', has(words, 'greeting'));
  add('change_it', has(words, 'changeIt'));
  add('thanks', has(words, 'thanks'));

  return {
    language: found ? detectLanguage(withoutAddress(message, found.parts), state.language) : language,
    intents, answer: findAnswer(text, message), isQuestion: /\?/.test(message), address: found?.parts ?? null, note, ...when,
  };
}

/** A clear yes or no. Anything mixed or longer gives null, and then we ask again. */
function findAnswer(text: string, message: string): Facts['answer'] {
  const words = withoutBreaks(without(text, 'filler'));
  const yes = has(withoutBreaks(text), 'yes');
  if (has(words, 'notRight')) return 'no'; // "sahi nahi hai" contains "sahi", but it is a no
  if (has(words, 'no')) {
    // "I was not at home" is no answer, but "no, not that" and "nahi ji" are.
    const startsWithNo = words.search(pattern('no')) === 0;
    return !yes && (startsWithNo || words.split(' ').length <= 3) ? 'no' : null;
  }
  if (!yes || has(words, 'but') || /\?/.test(message)) return null;
  const others = ['yes', 'thanks', 'today', 'tomorrow', 'dayAfter', 'morning', 'afternoon', 'evening', 'returnIt', 'prepaid'] as const;
  const unknown = others.reduce(without, words).split(' ').filter((w) => w && !/^\d+$/.test(w));
  return unknown.length <= 2 ? 'yes' : null;
}

/** "stop messaging me", or a message that is only "STOP", "please stop". Not "bus stop" and not "stop wasting my time". */
const isOptOut = (words: string) =>
  has(words, 'optOut') || (has(words, 'optOutAlone') && !has(words, 'returnIt') && isOnly(words, 'optOutAlone', 'filler', 'yes', 'thanks', 'greeting', 'no'));

function withoutAddress(message: string, parts: AddressParts): string {
  return [parts.line1, parts.landmark, parts.pincode].reduce<string>((text, part) => (part ? text.replace(part, ' ') : text), clean(message));
}

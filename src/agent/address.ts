import { clean, normalise } from './text';
import { has, isOnly } from './words';

/** Parts of an address found in one message. A landmark of null means "the customer says there is none". */
export interface AddressParts {
  line1?: string;
  landmark?: string | null;
  pincode?: string; // as typed, so it can still be wrong
  city?: string;
}
export type AddressField = 'line1' | 'landmark' | 'pincode';

/** From the pilot data: the first three digits of a pincode and the city. */
const CITY_BY_PREFIX: Record<string, string> = {
  110: 'Delhi', 226: 'Lucknow', 302: 'Jaipur', 400: 'Mumbai', 411: 'Pune', 500: 'Hyderabad', 560: 'Bengaluru', 600: 'Chennai', 641: 'Coimbatore', 800: 'Patna',
};
export const cityForPincode = (pincode: string) => CITY_BY_PREFIX[pincode.slice(0, 3)];
export const CITY_NAMES: Record<string, string> = {
  delhi: 'Delhi', 'new delhi': 'Delhi', lucknow: 'Lucknow', jaipur: 'Jaipur', mumbai: 'Mumbai', bombay: 'Mumbai', pune: 'Pune', hyderabad: 'Hyderabad', bengaluru: 'Bengaluru', bangalore: 'Bengaluru',
  chennai: 'Chennai', madras: 'Chennai', coimbatore: 'Coimbatore', patna: 'Patna', 'दिल्ली': 'Delhi', 'नई दिल्ली': 'Delhi', 'लखनऊ': 'Lucknow', 'जयपुर': 'Jaipur', 'मुंबई': 'Mumbai', 'पुणे': 'Pune', 'हैदराबाद': 'Hyderabad',
  'बेंगलुरु': 'Bengaluru', 'बैंगलोर': 'Bengaluru', 'चेन्नई': 'Chennai', 'पटना': 'Patna', 'சென்னை': 'Chennai', 'கோயம்புத்தூர்': 'Coimbatore', 'கோவை': 'Coimbatore', 'பெங்களூரு': 'Bengaluru', 'மும்பை': 'Mumbai',
};

// These work on the customer's own spelling, because the address is saved as typed.
const word = (alternatives: string, flags = 'giu') => new RegExp(`(?<![\\p{L}\\p{M}\\p{N}])(?:${alternatives})(?![\\p{L}\\p{M}\\p{N}])`, flags);
const PIN_LABEL = 'pin ?code|pin|postal code|zip ?code|पिन ?कोड|पिन|பின் ?கோடு?|பின்';
const IS = 'is|hai|hain|no|number|:|-|है|नंबर|எண்';
const LABELLED_PIN = new RegExp(`(?<![\\p{L}\\p{M}])(?:${PIN_LABEL})[\\s:.-]*(?:(?:${IS})[\\s:.-]*)*(\\d[\\d ]{0,8}\\d)(?!\\d)`, 'iu');
const BARE_PIN = /(?<!\d)([1-9]\d{2} ?\d{3})(?!\d)/g;
const PHONE = /(?<!\d)(?:\+?91[ -]?)?[6-9]\d{4}[ -]?\d{5}(?!\d)/g;

const NEAR_BEFORE = word('near to|near|nearby|close to|beside|next to|landmark\\s*(?:is|hai|:|-)?|लैंडमार्क(?:\\s*(?:है|:))?|லேண்ட்மார்க்(?:\\s*:)?', 'iu');
const OPPOSITE_BEFORE = word('opposite to|opposite|opp|behind|in front of', 'iu'); // kept in the text: "near" and "behind" are not the same
const NEAR_AFTER = new RegExp('\\s*(?:ke (?:paas|pas|nazdeek|najdeek)(?: mein| me)?|के (?:पास|नजदीक|निकट)|அருகில்|அருகே|பக்கத்தில்|பக்கம்|pakkathula|pakkathil|arugil|aruge)(?: hai| है)?$', 'iu');
const OPPOSITE_AFTER = /(?: ke (?:samne|saamne|peeche|piche)| के (?:सामने|पीछे)| எதிரில்| எதிரே| பின்புறம்| பின்னால்| ethiril| edhiril)(?: hai| है)?$/iu;

/** Words people put before the address itself. Removed again and again from the start: "Sorry, my address is ...". */
const LEAD = new RegExp(
  '^(?:' +
    [
      '(?:it|this|that)(?: is| should be|s|\'s)', '(?:sorry|oh|no|yes|ok|okay|please|actually|hi|hello|haan|nahi|ji|मतलब|जी|हाँ|हां|नहीं|माफ़ कीजिए|माफ कीजिए|மன்னிக்கவும்|ஆம்)(?=[ ,:-]|$)',
      '(?:my |the |our )?(?:full |complete |correct |new |right |exact |delivery |home |current )*(?:address|house|home|location|place)(?: is| :|:| -)(?: at)?',
      '(?:the )?(?:full|complete|correct|new|right|exact|delivery) address',
      '(?:please )?(?:deliver|send|bring|come)(?: it)? (?:to|at)', 'i (?:live|stay) (?:at|in)',
      '(?:mera |meri |hamara )?(?:poora |pura |sahi |naya |correct |full |new )*(?:address|pata|ghar|makaan)(?: ye| yeh)? hai', '(?:mera |hamara )?(?:poora |pura |sahi |naya |full )*(?:address|pata)(?=\\s*[:-])', '(?:sahi|naya|poora|pura) (?:address|pata)',
      '(?:मेरा |हमारा )?(?:पूरा |सही |नया )*(?:पता|एड्रेस|घर)(?: यह| ये)?(?: है|\\s*[:-])', '(?:सही|नया|पूरा) (?:पता|एड्रेस)',
      '(?:என் |என்னுடைய |எங்கள் )?(?:முழு |சரியான |புதிய )*(?:முகவரி|அட்ரஸ்|வீடு)(?=\\s*[:-]|\\s)', '(?:en )?(?:sariyana |full |pudhu )*(?:mugavari|address)(?=\\s*[:-])',
    ].join('|') +
    ')[\\s:,-]*',
  'iu',
);
const ABBREVIATION = /(?:^|[\s,])(?:no|nos|opp|apt|st|dr|rd|bldg|blk|flr|mr|mrs|smt|shri|sri|nr|h|ph|\p{L})$/iu;

/** Splits at commas, line breaks and full stops, but not after "No." or "M.G." */
function fragments(text: string): string[] {
  const parts: string[] = [];
  let current = '';
  for (const piece of text.split(/([,;\n।|!?]|\.(?=\s|$))/)) {
    if (piece === '.' && ABBREVIATION.test(current)) current += piece;
    else if (/^[,;\n।|!?.]$/.test(piece)) {
      parts.push(current);
      current = '';
    } else current += piece;
  }
  return [...parts, current].map((p) => p.trim()).filter(Boolean);
}

const ABOUT_ME = /^(?:i|we|my|our|main|maine|hum|mera|mere|mujhe|मैं|मैंने|मेरा|मेरे|मुझे|हम|நான்|எனக்கு|naan|enakku)(?: |$)/u;

/** A sentence to us rather than a piece of an address. */
function isChat(fragment: string, asked: AddressField | null): boolean {
  const words = normalise(fragment);
  if (has(words, 'verb') || has(words, 'addressWrong') || has(words, 'addressFine') || has(words, 'optOut') || has(words, 'injection')) return true;
  if (isOnly(words, 'yes', 'no', 'filler', 'greeting', 'thanks', 'notRight')) return true;
  const isDay = has(words, 'today') || has(words, 'tomorrow');
  if (/\d/.test(words) && has(words, 'addressWord') && !isDay) return false; // "12 Friday Market Road"
  if (!/\d/.test(words) && ABOUT_ME.test(words)) return true; // "I moved", "my phone is"
  const isTime = isDay || has(words, 'morning') || has(words, 'afternoon') || has(words, 'evening');
  if (isDay || (isTime && !has(words, 'addressWord'))) return true;
  if (asked === 'landmark' && words.split(' ').length <= 4 && has(words, 'offTopic')) return false; // "Rose Cinema"
  return !/\d/.test(words) && (['prepaid', 'returnIt', 'discount', 'human', 'wrongPerson', 'info', 'offTopic', 'anytime'] as const).some((topic) => has(words, topic));
}

/**
 * Finds address parts in a message. `asked` is the part we just asked for, so that "City Library" alone can be a landmark.
 * `rest` is everything that is not part of the address, for example "deliver it tomorrow evening".
 */
export function findAddress(message: string, asked: AddressField | null): { parts: AddressParts; rest: string } | null {
  let text = clean(message).replace(PHONE, ' ');
  const parts: AddressParts = {};
  const rest: string[] = [];

  const labelled = text.match(LABELLED_PIN);
  const bare = [...text.matchAll(BARE_PIN)].at(-1); // after "not 560001 but 560038" the last one counts
  const alone = asked ? text.match(/(?:^|[,\n.] ?|\s)(\d{4,8})\s*\.?$/) : null; // a typo such as "56003" at the end
  const pin = bare ?? labelled ?? (alone && (asked === 'pincode' || alone.index! > 0) ? alone : null);
  if (pin) {
    parts.pincode = pin[1]!.replace(/ /g, '');
    text = text.replace(LABELLED_PIN, ' , ').replace(pin[1]!, ' , ');
  }
  text = text.replace(word(`(?:the |my |और |and |aur )?(?:${PIN_LABEL})(?: ?(?:${IS}))*(?: (?:wrong|galat|गलत|incorrect))?(?: hai| है)?`), ' , ');

  const line1: string[] = [];
  let afterNear = false;
  for (let fragment of fragments(text)) {
    if (has(normalise(fragment), 'noLandmark') || (asked === 'landmark' && isOnly(normalise(fragment), 'nothing', 'no', 'filler'))) {
      parts.landmark = null;
      continue;
    }
    if (isChat(fragment, asked)) {
      // "Sorry, it is 12 Palm Street" is chat plus an address; "deliver tomorrow" is only chat.
      const inner = stripLead(fragment);
      const isStreet = /\d/.test(inner) || has(normalise(inner), 'addressWord');
      if (inner === fragment || !isStreet || isChat(inner, asked)) {
        rest.push(fragment);
        continue;
      }
    }
    fragment = stripLead(fragment);
    if (!/[\p{L}\p{N}]/u.test(fragment)) continue;

    const city = CITY_NAMES[tidy(fragment).toLowerCase()];
    if (city) {
      parts.city = city;
      continue;
    }
    const before = fragment.match(NEAR_BEFORE);
    const opposite = fragment.match(OPPOSITE_BEFORE);
    if (before || opposite) {
      const at = (before ?? opposite)!;
      const place = before ? fragment.slice(at.index! + at[0].length) : fragment.slice(at.index!);
      const street = tidy(fragment.slice(0, at.index!));
      if (street) line1.push(street);
      afterNear = true;
      const landmark = tidy(place.replace(NEAR_AFTER, '').replace(/^\s*(?:the|a) /i, '').replace(/ (?:hai|है)$/, ''));
      if (landmark) parts.landmark = landmark;
    } else if (NEAR_AFTER.test(fragment) && (line1.length || asked === 'landmark' || !/\d/.test(fragment))) {
      parts.landmark = tidy(fragment.replace(NEAR_AFTER, ''));
      afterNear = true;
    } else if (OPPOSITE_AFTER.test(fragment) && (line1.length || asked === 'landmark' || !/\d/.test(fragment))) {
      parts.landmark = tidy(fragment.replace(/ (?:hai|है)$/, ''));
      afterNear = true;
    } else {
      line1.push(tidy(fragment));
    }
  }

  const street = line1.join(', ');
  const words = normalise(street);
  const hasShape = (/\d/.test(words) || has(words, 'addressWord')) && street.length >= 4;
  if (street && asked === 'landmark' && parts.landmark === undefined && !/\?/.test(message) && words.split(' ').length <= 8) parts.landmark = street;
  else if (street && hasShape && (asked || pin || afterNear || (/\d/.test(words) && has(words, 'addressWord')))) parts.line1 = street;
  else if (street) rest.push(street);

  if (!Object.keys(parts).length) return null;
  if (!asked && !pin && parts.line1 === undefined) return null; // "near the park tomorrow" is not an address
  return { parts, rest: rest.join('. ') };
}

function stripLead(fragment: string): string {
  let text = fragment;
  for (let next = text.replace(LEAD, ''); next !== text; next = text.replace(LEAD, '')) text = next;
  return text.trim();
}
const tidy = (text: string) => text.replace(/\s+/g, ' ').replace(/^[\s,:.-]+|[\s,:-]+$/g, '').replace(/ (?:and(?: the)?|aur|और|மற்றும்)$/i, '');

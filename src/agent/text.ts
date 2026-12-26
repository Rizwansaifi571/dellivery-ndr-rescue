/** Turns a message into plain lowercase words, so that the word lists stay short. */

// Different spellings of the same word, written once here instead of in every list. Applied to whole words only.
const SPELLINGS: Record<string, string> = {
  nahi: 'nahin nhi nhin nai nahee naheen nehi', haan: 'han haa haaan hn hanji haanji', theek: 'thik thk teek theak tik',
  kal: 'kl', parso: 'parson prso parsoo parsu', shaam: 'sham shm shaamko', subah: 'subha suba sube subhe', aaj: 'aj',
  dopahar: 'dopeher dophar dopaher dopehar', chahiye: 'chaiye chahie chahiy cahiye chaahiye chahiyee', hai: 'h he hain hy',
  wapas: 'vapas waapas vapis wapis', message: 'msg msgs messages mesage massage sms text texts msgss', karo: 'kro', kar: 'kr krr',
  tomorrow: 'tmrw tmr tomorow tommorow tommorrow tomoro 2moro tmrow', please: 'pls plz plss', you: 'u', cancel: 'cancle cancell',
  address: 'adress addres adres addr', pata: 'patta', galat: 'galt glt', dont: 'donot dnt', naalai: 'nalai naalaiku nalaiku naalaikku nalaikku naalaiki',
  neighbour: 'neighbor nabour nebour', neighbours: 'neighbors', pehle: 'pahle pehele phle pahele', chhod: 'chod chhodh', padosi: 'padausi parosi padoshi',
  vendam: 'vendaam venda venam venaam vendaa', illai: 'illa ille', saayangalam: 'sayangalam sayandhiram saayandhiram sayanthiram saayankaalam sayangaalam',
  kaalai: 'kaalaila kalaila kaalaiyil kalaiyil', madhiyam: 'mathiyam madhyanam mathiyanam matiyam', maalai: 'malai maalaila maalaiyil',
  'नहीं': 'नही नहि नई', 'हां': 'हा', 'मैसेज': 'मेसेज मैसेजेस मेसेजेस संदेश मैसेजों', 'ऑर्डर': 'आर्डर ओर्डर', 'ठीक': 'ठिक',
  'மெசேஜ்': 'மெசேஜ மெஸேஜ் மெசேஜை மெசேஜ்களை செய்தி செய்திகள் செய்திகளை', 'வேண்டாம்': 'வேணாம் வேண்டா வேணா', 'இல்லை': 'இல்ல இல்லே',
};
const spelling = new Map(Object.entries(SPELLINGS).flatMap(([word, variants]) => variants.split(' ').map((v) => [fold(v), fold(word)] as const)));

/** One Unicode form, ASCII digits, no invisible characters. Safe for text we keep, such as an address. */
export function clean(text: string): string {
  return text
    .normalize('NFC')
    .replace(/[०-९]/g, (d) => String(d.charCodeAt(0) - 0x0966)) // Devanagari digits
    .replace(/[௦-௯]/g, (d) => String(d.charCodeAt(0) - 0x0be6)) // Tamil digits
    .replace(/[\u200b-\u200f\u2060\ufe0e\ufe0f\ufeff]|[\u{1f3fb}-\u{1f3ff}]/gu, '') // zero-width characters, skin tones
    .replace(/[^\S\n]+/g, ' ')
    .trim();
}

/** Lowercase, and without the small marks that people often leave out in Hindi: हाँ and हां, ज़रूर and जरूर. */
export function fold(text: string): string {
  return text.toLowerCase().normalize('NFC').replace(/\u093c/g, '').replace(/\u0901/g, '\u0902');
}

/** Words separated by single spaces. Sentence breaks become "|", so "kal nahi, parso" keeps its two halves apart. */
export function normalise(text: string): string {
  const words = fold(clean(text))
    .replace(/['’‘`]/g, '')
    .replace(/\b(do|did|does|have) not\b/g, '$1nt')
    .replace(/(\d)\.(\d\d)(?!\d)/g, '$1:$2') // 5.30 -> 5:30
    .replace(/(\d)(am|pm|baje|bje)\b/g, '$1 $2')
    .replace(/[.,;!?।\n]+/g, ' | ')
    .replace(/[^\p{L}\p{M}\p{N}\p{Extended_Pictographic}|/:-]/gu, ' ')
    .replace(/(\p{L})\1{2,}/gu, '$1') // pleaseeee -> please
    .split(/\s+/)
    .map((word) => spelling.get(word) ?? word)
    .join(' ');
  return words.replace(/^[ |]+|[ |]+$/g, '');
}

/** The same words without the sentence breaks. */
export const withoutBreaks = (normalised: string) => normalised.replace(/ ?\| ?/g, ' ').trim();

/**
 * Builds one search pattern from a word list. In a list, "cancel*" matches any ending (Tamil and Hindi add endings to words)
 * and "message .. band" allows up to three words in between.
 */
export function wordPattern(phrases: string[]): RegExp {
  const parts = phrases
    .map((p) => fold(p))
    .sort((a, b) => b.length - a.length) // longest first: "day after tomorrow" before "tomorrow"
    .map((p) =>
      p.replace(/[+?()[\]{}^$\\]/g, '\\$&').replace(/ \.\. /g, ' (?:[^ |]+ ){0,3}').replaceAll('*', '[^ |]*'),
    );
  return new RegExp(`(?<=^| )(?:${parts.join('|')})(?= |$)`, 'gu');
}

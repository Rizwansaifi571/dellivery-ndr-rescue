// Fills the console with about 40 invented conversations, marked "simulated". They are played through the running app
// against the real sandbox, on our own account:   npm run seed:demo -- https://YOUR-APP.vercel.app [batch-name]
// It needs CRON_SECRET in .env, the same as in the app. The TMS allows 30 requests a minute, so a full run takes about 8 minutes.
// Safe to stop and run again: a chat that exists is found by its name, and a repeated message is not handled twice.
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { sleep } from '../src/util';

if (existsSync('.env')) process.loadEnvFile('.env');
const APP = (process.argv[2] ?? '').replace(/\/$/, '');
const BATCH = process.argv[3] ?? 'batch-1';
const SECRET = process.env.CRON_SECRET;
if (!/^https?:\/\//.test(APP) || !SECRET) {
  console.error('Usage: npm run seed:demo -- <APP_URL> [batch-name]   (CRON_SECRET must be set in .env)');
  process.exit(1);
}

const [REACH, ADDRESS, LATER, REFUSED, CASH] = ['CUSTOMER_NOT_REACHABLE', 'ADDRESS_ISSUE', 'FUTURE_DELIVERY_REQUESTED', 'CUSTOMER_REFUSED', 'COD_NOT_READY'] as const;
// "!reminder" and "!handover" skip the waiting time of a customer who does not answer.
type Chat = [name: string, reason: string, language: string, ...says: string[]];
const chats: Chat[] = [
  // Booked
  ['Aarav Demo', REACH, 'en', 'tomorrow evening please', 'yes'],
  ['Diya Demo', REACH, 'hinglish', 'kal shaam ko bhej do', 'haan'],
  ['Kabir Demo', REACH, 'hi', 'कल सुबह भेज दीजिए', 'हाँ'],
  ['Meena Demo', REACH, 'ta', 'நாளை காலை வாங்க', 'ஆம்'],
  ['Rohan Demo', LATER, 'hinglish', 'kal subah bhej do', 'haan but shaam ko', 'haan'],
  ['Sara Demo', LATER, 'en', 'evening is better', 'tomorrow', 'yes', 'thank you'],
  ['Ishaan Demo', LATER, 'hi', 'परसों शाम को', 'हाँ', 'धन्यवाद'],
  ['Kavya Demo', LATER, 'ta', 'நாளை மறுநாள் மாலை', 'ஆம், சரி'],
  ['Vihaan Demo', CASH, 'en', 'I will have cash tomorrow afternoon', 'yes'],
  ['Anika Demo', REFUSED, 'hinglish', 'haan chahiye', 'kal dopahar', 'haan'],
  ['Neel Demo', REFUSED, 'en', 'Can you give me a discount?', 'ok, tomorrow evening', 'yes'],
  ['Tara Demo', REACH, 'en', 'tomorrow morning', 'no', 'tomorrow evening', 'yes'],
  // Address fixed
  ['Arjun Demo', ADDRESS, 'en', '12 Sample Road, near post office, 400021', 'yes', 'no thanks'],
  ['Pooja Demo', ADDRESS, 'hinglish', 'pata galat hai, makaan 45 Test Nagar, mandir ke paas, 400021', 'haan', 'kal shaam', 'haan'],
  ['Dev Demo', ADDRESS, 'hi', 'मकान 12, गांधी रोड, डाकघर के पास, पिनकोड 40002', '400021', 'हाँ'],
  ['Latha Demo', ADDRESS, 'ta', '12 Sample Street', 'லேண்ட்மார்க் இல்லை', '400021', 'ஆம்'],
  ['Nikhil Demo', ADDRESS, 'en', '7 Example Lane, near City Park, 999999', '400021', 'yes', 'yes', 'tomorrow morning', 'yes'],
  // Prepaid
  ['Riya Demo', CASH, 'en', 'Can I pay by UPI?', 'yes', 'tomorrow afternoon', 'yes'],
  ['Yash Demo', CASH, 'hinglish', 'online payment kar dunga', 'haan'],
  ['Sunita Demo', CASH, 'hi', 'ऑनलाइन पेमेंट करना है', 'हाँ', 'कल शाम', 'हाँ'],
  ['Priya Demo', CASH, 'ta', 'UPI மூலம் பணம் செலுத்துகிறேன்', 'ஆம்'],
  // Returned
  ['Karan Demo', REFUSED, 'en', 'I never ordered this', 'yes'],
  ['Neha Demo', REFUSED, 'hinglish', 'mujhe nahi chahiye, wapas le jao', 'haan'],
  ['Mohan Demo', REFUSED, 'hi', 'मैंने यह ऑर्डर नहीं किया', 'हाँ'],
  ['Selvi Demo', REFUSED, 'ta', 'நான் ஆர்டர் செய்யவில்லை', 'ஆம்'],
  ['Aditi Demo', REACH, 'en', 'tomorrow evening', 'yes', 'cancel it, I do not want it any more', 'yes'], // rescued first, returned later
  // Opted out
  ['Varun Demo', REACH, 'en', 'STOP'],
  ['Isha Demo', LATER, 'hinglish', 'message mat bhejo, STOP'],
  // Needs a person
  ['Farah Demo', REACH, 'en', 'I want to talk to a person'],
  ['Manoj Demo', REFUSED, 'hinglish', 'tum log bilkul bekaar ho, chor kahin ke'],
  ['Geeta Demo', REACH, 'hi', 'गलत नंबर है'],
  ['Bala Demo', ADDRESS, 'ta', 'ஒரு ஆளிடம் பேச வேண்டும்'],
  ['Simran Demo', LATER, 'en', 'blue elephant seventeen', 'purple window jump'],
  // No reply
  ['Omkar Demo', REACH, 'en', '!reminder', '!handover'],
  ['Zoya Demo', CASH, 'hinglish', '!reminder', '!handover'],
  ['Harsh Demo', REACH, 'hi', '!reminder'],
  ['Divya Demo', LATER, 'ta', '!reminder', 'நாளை மாலை', 'ஆம்'], // the reminder worked
  // Still open
  ['Rahul Demo', REACH, 'en'],
  ['Anita Demo', ADDRESS, 'hi', 'पता गलत है'],
  ['Sameer Demo', LATER, 'hinglish', 'parso shaam'],
];

async function post(path: string, body: unknown, headers: Record<string, string> = {}): Promise<any> {
  for (let attempt = 1; ; attempt++) {
    const response = await fetch(APP + path, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) }).catch(() => null);
    if (response?.ok) return response.json();
    const retry = !response || response.status === 409 || response.status === 429 || response.status >= 500;
    if (!retry || attempt === 5) throw new Error(`${path.replace(/[0-9a-f-]{36}/, '...')} answered ${response?.status ?? 'nothing'}`);
    await sleep(4_000 * attempt);
  }
}

/** Always the same id for the same line of the same chat, so a second run repeats nothing. */
function messageId(ref: string, line: number): string {
  const h = createHash('sha256').update(`${ref}:${line}`).digest('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-8${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

async function play([name, reason, language, ...says]: Chat, number: number): Promise<boolean> {
  const ref = `${BATCH}-${String(number).padStart(2, '0')}`;
  const { conversation_id: id, existed } = await post('/api/simulate', { ref, reason, language, name }, { Authorization: `Bearer ${SECRET}` });
  for (const [line, text] of says.entries()) {
    if (text.startsWith('!')) await post(`/api/demo/${id}`, { step: text.slice(1) });
    else await post(`/api/chat/${id}`, { client_id: messageId(ref, line), text });
  }
  console.log(`${existed ? 'again' : 'ok   '} ${ref} ${language.padEnd(8)} ${reason}`);
  return existed;
}

const queue = [...chats.entries()];
let failed = 0;
// Two at a time, and one new chat per worker every 25 seconds. That leaves room in the rate limit for people who use the app.
await Promise.all([1, 2].map(async () => {
  for (let next = queue.shift(); next; next = queue.shift()) {
    const [i, chat] = next;
    const started = Date.now();
    const existed = await play(chat, i + 1).catch((error) => { failed++; console.log(`FAIL  ${BATCH}-${i + 1} ${(error as Error).message}`); return false; });
    if (!existed && queue.length) await sleep(25_000 - (Date.now() - started));
  }
}));
console.log(`${chats.length - failed} of ${chats.length} chats are in place. ${failed ? 'Run the same command again to finish the rest.' : ''}`);
process.exitCode = failed ? 1 : 0;

import type { Language } from './agent/language';

/** What the call adds to the agent's own sentences. Used in the browser, so it must not import any server code. */
export const CALL_WORDS: Record<Language, { option: (digit: number, text: string) => string; person: string; stop: string; pincode: string; askPerson: string }> = {
  en: {
    option: (n, text) => `For "${text}", press ${n}.`, person: 'To talk to a person, press 0.', stop: 'To get no more messages, press 9.',
    pincode: 'Type the 6 digits and press the hash key.', askPerson: 'I want to talk to a person',
  },
  hinglish: {
    option: (n, text) => `"${text}" ke liye ${n} dabaiye.`, person: 'Kisi vyakti se baat karne ke liye 0 dabaiye.', stop: 'Messages band karne ke liye 9 dabaiye.',
    pincode: '6 digit type karke hash dabaiye.', askPerson: 'Mujhe kisi insaan se baat karni hai',
  },
  hi: {
    option: (n, text) => `"${text}" के लिए ${n} दबाइए।`, person: 'किसी व्यक्ति से बात करने के लिए 0 दबाइए।', stop: 'मैसेज बंद करने के लिए 9 दबाइए।',
    pincode: '6 अंक टाइप करके हैश दबाइए।', askPerson: 'मुझे किसी इंसान से बात करनी है',
  },
  ta: {
    option: (n, text) => `"${text}" என்றால் ${n} அழுத்தவும்.`, person: 'ஒருவரிடம் பேச 0 அழுத்தவும்.', stop: 'மெசேஜ் வேண்டாம் என்றால் 9 அழுத்தவும்.',
    pincode: '6 இலக்கங்களை அழுத்தி, பிறகு ஹாஷ் அழுத்தவும்.', askPerson: 'நான் ஒரு நபரிடம் பேச வேண்டும்',
  },
};

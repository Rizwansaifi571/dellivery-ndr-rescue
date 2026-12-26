/** What a word list can be about. Every message is checked against all four languages, because people mix them. */
export interface Words {
  // Requests
  optOut: string[]; // anywhere in the message
  optOutAlone: string[]; // only if it is the whole message, so that "stop wasting my time" or "bus stop" is not an opt-out
  abuse: string[];
  wrongPerson: string[];
  human: string[];
  discount: string[];
  prepaid: string[];
  notPrepaid: string[];
  returnIt: string[];
  notReturn: string[]; // "don't cancel it"
  cash: string[];
  anytime: string[];
  addressWrong: string[];
  addressFine: string[];
  info: string[];
  offTopic: string[];
  injection: string[];
  received: string[]; // "the parcel is already here"
  notReceived: string[]; // sounds like it, but is not: "not received", "I got your message", "if I get it"
  note: string[]; // for the delivery person: "leave it with my neighbour"
  greeting: string[];
  thanks: string[];
  // Answers
  yes: string[];
  no: string[];
  notRight: string[]; // a no, even next to a yes word: "sahi nahi hai"
  changeIt: string[]; // "yes, change it" confirms a change, but not a booking
  but: string[];
  filler: string[]; // words that change nothing next to a yes
  // Dates and times
  today: string[];
  tomorrow: string[];
  dayAfter: string[];
  nextWeek: string[];
  weekdays: string[][]; // Sunday first
  months: string[][]; // January first
  morning: string[];
  afternoon: string[];
  evening: string[];
  negation: string[]; // "not that day"
  past: string[]; // "kal ghar pe nahi tha" is about yesterday
  // Address
  addressWord: string[];
  noLandmark: string[];
  nothing: string[]; // the answer when we asked for a landmark and there is none
  verb: string[]; // delivery verbs: a sentence with one is not an address
}
export type Topic = Exclude<keyof Words, 'weekdays' | 'months'>;

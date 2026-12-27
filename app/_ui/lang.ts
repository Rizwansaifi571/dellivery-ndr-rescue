/** The language of a text for the browser, taken from its letters: it picks the voice of a screen reader and our line height. */
export const langOf = (text: string): 'hi' | 'ta' | undefined =>
  /[\u0b80-\u0bff]/.test(text) ? 'ta' : /[\u0900-\u097f]/.test(text) ? 'hi' : undefined;

'use client';
import { useEffect, useRef, useState } from 'react';
import type { Language } from '@/src/agent/language';

/** Speaking and listening with what the browser has. Both are optional: every call also works with the screen alone. */

/** The browser's own types do not know speech recognition yet. */
interface Recognition {
  lang: string;
  interimResults: boolean;
  onresult: ((event: { results: ArrayLike<ArrayLike<{ transcript: string }> & { isFinal: boolean }> }) => void) | null;
  onerror: ((event: { error: string }) => void) | null;
  onend: (() => void) | null;
  start(): void;
  abort(): void;
}
const recognitionClass = (): (new () => Recognition) | undefined => {
  const w = window as unknown as Record<string, new () => Recognition>;
  return w.SpeechRecognition ?? w.webkitSpeechRecognition;
};

/** The voice follows the script of each line, because one message can hold two languages. */
const voiceOf = (text: string): 'ta' | 'hi' | 'en' => (/[\u0b80-\u0bff]/.test(text) ? 'ta' : /[\u0900-\u097f]/.test(text) ? 'hi' : 'en');

export function useSpeech() {
  const [voices, setVoices] = useState<SpeechSynthesisVoice[]>([]);
  useEffect(() => {
    if (!('speechSynthesis' in window)) return;
    const read = () => setVoices(speechSynthesis.getVoices());
    read(); // empty in some browsers until the event below
    speechSynthesis.addEventListener('voiceschanged', read);
    return () => {
      speechSynthesis.removeEventListener('voiceschanged', read);
      speechSynthesis.cancel();
    };
  }, []);
  const find = (language: string) => voices.find((v) => v.lang.replace('_', '-') === `${language}-IN`) ?? voices.find((v) => v.lang.startsWith(language));

  return {
    /** False if this device cannot read the text aloud. Then the text on the screen has to do. */
    canSpeak: (text: string) => Boolean(find(voiceOf(text))),
    speak(lines: string[]) {
      if (!('speechSynthesis' in window)) return;
      speechSynthesis.cancel();
      for (const line of lines.flatMap((l) => l.split('\n'))) {
        const voice = find(voiceOf(line));
        if (!voice) continue; // a wrong voice would read Hindi or Tamil letters as nonsense
        const spoken = new SpeechSynthesisUtterance(line);
        spoken.voice = voice;
        spoken.lang = voice.lang;
        speechSynthesis.speak(spoken);
      }
    },
    silence: () => { if ('speechSynthesis' in window) speechSynthesis.cancel(); },
  };
}

const LISTEN_IN: Record<Language, string> = { en: 'en-IN', hinglish: 'hi-IN', hi: 'hi-IN', ta: 'ta-IN' };

/** One sentence at a time, started by a button, so the microphone is never open without the customer knowing. */
export function useListening(onText: (text: string) => void) {
  const [supported, setSupported] = useState(false);
  const [heard, setHeard] = useState<string | null>(null); // null: not listening
  const [problem, setProblem] = useState<string | null>(null);
  const current = useRef<Recognition | null>(null);
  useEffect(() => {
    setSupported(Boolean(recognitionClass()));
    return () => current.current?.abort();
  }, []);

  const start = (language: Language) => {
    const recognition = new (recognitionClass()!)();
    current.current = recognition;
    recognition.lang = LISTEN_IN[language];
    recognition.interimResults = true;
    let final = '';
    recognition.onresult = ({ results }) => {
      const all = Array.from(results);
      setHeard(all.map((r) => r[0]!.transcript).join(' '));
      final = all.filter((r) => r.isFinal).map((r) => r[0]!.transcript).join(' ');
    };
    recognition.onerror = ({ error }) => {
      if (error === 'aborted') return;
      setProblem(error === 'not-allowed' ? 'The microphone is not allowed. Use the keys or type your answer.' : 'I did not hear anything. Try again, use the keys or type your answer.');
    };
    recognition.onend = () => {
      setHeard(null);
      if (final.trim()) onText(final.trim());
    };
    setProblem(null);
    setHeard('');
    recognition.start();
  };
  return { supported, heard, problem, start, stop: () => current.current?.abort() };
}

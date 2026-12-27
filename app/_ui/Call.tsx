'use client';
import { useEffect, useRef, useState } from 'react';
import type { CallView } from '@/src/call';
import { CALL_WORDS } from '@/src/call-words';
import type { ChatMessage } from '@/src/chat-api';
import styles from './Call.module.css';
import { Composer } from './Chat';
import { Icon } from './Icon';
import { langOf } from './lang';
import { errorText, request } from './request';
import { useListening, useSpeech } from './speech';
import { usePolling } from './usePolling';

const RINGING_MS = 45_000;
const KEYS = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '*', '0', '#'];

/**
 * A call in the browser. It stands in for a phone provider and says so. Every answer (spoken, key or typed) becomes text
 * for the same chat route, so the agent does not know the difference.
 */
export function Call({ id, close }: { id: string; close?: () => void }) {
  const [view, setView] = useState<CallView | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [digits, setDigits] = useState('');
  const speech = useSpeech();
  const said = useRef(0); // id of the last message that was read aloud

  const step = async (name: 'ring' | 'answer' | 'miss' | 'end') => {
    try {
      const next = await request<CallView>(`/api/call/${id}`, { step: name });
      setView(next);
      setProblem(null);
      return next;
    } catch (error) {
      setProblem(errorText(error));
      return null;
    }
  };

  useEffect(() => {
    // An open call is continued, for example after a reload. Otherwise it starts to ring.
    void request<CallView>(`/api/call/${id}`).then((now) => {
      said.current = now.messages.at(-1)?.id ?? 0;
      return now.status === 'active' ? setView(now) : step('ring').then(() => {});
    }, (error) => setProblem(errorText(error)));
  }, [id]);

  const status = view?.status;
  useEffect(() => {
    if (status !== 'ringing') return;
    const timer = setTimeout(() => void step('miss'), RINGING_MS);
    return () => clearTimeout(timer);
  }, [status]);

  const words = CALL_WORDS[view?.language ?? 'en'];
  /** What the voice says after the agent's own sentences. */
  const keyHelp = (v: CallView, first = false) => {
    const w = CALL_WORDS[v.language];
    return v.asksPincode ? [w.pincode] : [...v.quickReplies.map((text, i) => w.option(i + 1, text)), ...(first ? [w.person, w.stop] : [])];
  };
  const show = (v: CallView) => {
    setView(v);
    const fresh = v.messages.filter((m) => m.id > said.current && m.from !== 'you');
    if (!fresh.length) return;
    said.current = v.messages.at(-1)!.id;
    speech.speak([...fresh.map((m) => m.text), ...keyHelp(v)]);
  };

  // Brings the words of a person who joins the call.
  usePolling(async () => {
    if (status !== 'active' || busy) return;
    await request<CallView>(`/api/call/${id}`).then(show, () => {});
  }, 3_000);

  const answer = async () => {
    const next = await step('answer');
    if (next?.status !== 'active') return;
    // The opening says who calls and why. The reminder after it was only for the chat.
    said.current = next.messages.at(-1)?.id ?? 0;
    if (next.messages[0]) speech.speak([next.messages[0].text, ...keyHelp(next, true)]);
  };
  const say = async (text: string) => {
    if (busy) return;
    speech.silence();
    setBusy(true);
    setDigits('');
    setProblem(null);
    try {
      await request(`/api/chat/${id}`, { client_id: crypto.randomUUID(), text });
      show(await request<CallView>(`/api/call/${id}`));
    } catch (error) {
      setProblem(errorText(error));
    } finally {
      setBusy(false);
    }
  };
  const listening = useListening((text) => void say(text));
  const hangUp = async () => {
    speech.silence();
    listening.stop();
    await step(status === 'ringing' ? 'miss' : 'end');
  };
  const press = (key: string) => {
    if (view!.asksPincode) {
      if (key === '#') return digits && void say(digits);
      return setDigits(key === '*' ? '' : (digits + key).slice(0, 6));
    }
    const option = view!.quickReplies[Number(key) - 1];
    if (option) void say(option);
    if (key === '0') void say(words.askPerson);
    if (key === '9') void say('STOP');
  };

  const label = <p className={styles.label}><Icon name="info" size={16} /> Browser call. It stands in for a phone provider: no phone rings and no number is dialled.</p>;
  if (!view) return <section className={`on-ink ${styles.call}`}>{label}<p className={styles.center} role={problem ? 'alert' : 'status'}>{problem ?? 'Starting the call…'}</p>{problem && close && <Back close={close} />}</section>;

  if (view.status === 'ringing') {
    return (
      <section className={`on-ink ${styles.call}`} aria-label="Incoming call">
        {label}
        <div className={styles.center}>
          <span className={styles.ring}><Icon name="phone" size={40} /></span>
          <h1>{view.brand} delivery</h1>
          <p role="status">Incoming call from the automatic assistant</p>
          {problem && <p className="notice bad" role="alert">{problem}</p>}
          <div className={styles.answer}>
            <button type="button" className="button danger" onClick={hangUp}><Icon name="hangup" /> Decline</button>
            <button type="button" className="button primary" onClick={answer} autoFocus><Icon name="phone" /> Answer</button>
          </div>
        </div>
      </section>
    );
  }
  if (view.status !== 'active') {
    return (
      <section className={`on-ink ${styles.call}`} aria-label="Call">
        {label}
        <div className={styles.center}>
          <h1>The call has ended</h1>
          <p>{view.messages.findLast((m) => m.from !== 'you')?.text}</p>
          {problem && <p className="notice bad" role="alert">{problem}</p>}
          {close ? <Back close={close} /> : <a className="button" href={`/chat/${id}`}>Continue in the chat</a>}
        </div>
      </section>
    );
  }

  const spoken = lastTurn(view.messages);
  const text = spoken.map((m) => m.text).join('\n');
  const usable = (key: string) => (view.asksPincode ? true : key === '0' || key === '9' || Boolean(view.quickReplies[Number(key) - 1]));
  return (
    <section className={styles.call} aria-label={`Call with ${view.brand} delivery`}>
      {label}
      <header className={styles.header}>
        <h1>{view.brand} delivery</h1>
        <button type="button" className="button danger" onClick={hangUp}><Icon name="hangup" /> Hang up</button>
      </header>
      <div className={styles.words}>
        <div role="log" aria-live="polite">
          {spoken.map((m) => <p key={m.id} lang={langOf(m.text)}>{m.from === 'person' && <strong>Delivery team: </strong>}{m.text}</p>)}
        </div>
        {speech.canSpeak(text)
          ? <button type="button" className="button" onClick={() => speech.speak([text, ...keyHelp(view, true)])}><Icon name="refresh" /> Say it again</button>
          : <p className="notice warn">This device has no voice for this language. Please read the text.</p>}
      </div>

      {(problem ?? listening.problem) && <p className="notice bad" role="alert">{problem ?? listening.problem}</p>}
      <div className={styles.controls}>
        <div className={styles.pad} role="group" aria-label="Keypad">
          {KEYS.map((key) => (
            <button key={key} type="button" className="button" aria-label={key === '#' ? 'hash' : key === '*' ? 'star, delete' : key} disabled={busy || !usable(key)} onClick={() => press(key)}>{key}</button>
          ))}
        </div>
        <ul className={styles.help}>
          {view.asksPincode ? <li><output className={styles.digits}>{digits.padEnd(6, '·')}</output>{words.pincode}</li> : (
            <>
              {view.quickReplies.map((option, i) => <li key={option}><b>{i + 1}</b><span lang={langOf(option)}>{option}</span></li>)}
              <li><b>0</b><span lang={langOf(words.person)}>{words.person}</span></li>
              <li><b>9</b><span lang={langOf(words.stop)}>{words.stop}</span></li>
            </>
          )}
        </ul>
      </div>
      <div className={styles.speak}>
        {listening.supported ? (
          <button type="button" className="button primary" disabled={busy || listening.heard !== null} onClick={() => { speech.silence(); listening.start(view.language); }}>
            <Icon name="mic" /> {listening.heard === null ? 'Speak' : 'Listening…'}
          </button>
        ) : <p>This browser cannot listen. Use the keys or type.</p>}
        <p role="status">{busy ? 'One moment…' : listening.heard}</p>
      </div>
      <Composer send={(t) => void say(t)} label="Or type your answer" disabled={busy} />
    </section>
  );
}

const Back = ({ close }: { close: () => void }) => <button type="button" className="button" onClick={close}>Back to the chat</button>;

/** The sentences since the customer last said something, without the chat reminder at the start of a call. */
function lastTurn(messages: ChatMessage[]): ChatMessage[] {
  const mine = messages.findLastIndex((m) => m.from === 'you');
  return mine < 0 ? messages.slice(0, 1) : messages.slice(mine + 1);
}

'use client';
import { type FormEvent, useCallback, useEffect, useRef, useState } from 'react';
import type { ChatMessage, ChatView } from '@/src/chat-api';
import styles from './Chat.module.css';
import { Icon } from './Icon';
import { Paused } from './Paused';
import { Loading, Problem } from './States';
import { langOf } from './lang';
import { RequestError, errorText, request } from './request';
import { clock, dayName } from './time';
import { usePolling } from './usePolling';

const GONE = 'This chat does not exist. Please check the link.';
const MAX_LENGTH = 1_000;

/** A message of ours that the server has not answered yet. */
interface Outgoing {
  clientId: string;
  text: string;
  error: string | null;
}

/**
 * The customer's chat. `readUrl` may point to an endpoint that returns more than the chat; `onData` receives all of it.
 */
export function Chat<T extends ChatView>({ id, readUrl = `/api/chat/${id}`, onData }: { id: string; readUrl?: string; onData?: (data: T) => void }) {
  const [view, setView] = useState<ChatView | null>(null);
  const [outgoing, setOutgoing] = useState<Outgoing[]>([]);
  const [problem, setProblem] = useState<string | null>(null);
  const messages = useRef<ChatMessage[]>([]);
  const lastId = () => messages.current.at(-1)?.id ?? 0;

  const show = useCallback((data: ChatView) => {
    const known = new Set(messages.current.map((m) => m.id));
    messages.current = [...messages.current, ...data.messages.filter((m) => !known.has(m.id))].sort((a, b) => a.id - b.id);
    setView({ ...data, messages: messages.current });
  }, []);

  const { paused, resume, refresh } = usePolling(async () => {
    try {
      const data = await request<T>(`${readUrl}?after=${lastId()}`);
      show(data);
      onData?.(data);
      setProblem(null);
    } catch (error) {
      setProblem(error instanceof RequestError && error.status === 404 ? GONE : errorText(error));
    }
  }, 3_000);

  // The same client id on every try, so the server never handles a message twice.
  const send = async (text: string, clientId: string = crypto.randomUUID()) => {
    if (paused) resume();
    setOutgoing((all) => [...all.filter((o) => o.clientId !== clientId), { clientId, text, error: null }]);
    try {
      show(await request<ChatView>(`/api/chat/${id}?after=${lastId()}`, { client_id: clientId, text }));
      setOutgoing((all) => all.filter((o) => o.clientId !== clientId));
      if (onData) void refresh();
    } catch (error) {
      setOutgoing((all) => all.map((o) => (o.clientId === clientId ? { ...o, error: errorText(error) } : o)));
    }
  };

  const waiting = outgoing.some((o) => !o.error);
  const stored = new Set(view?.messages.map((m) => m.clientId));
  const failed = (clientId: string | null) => outgoing.find((o) => o.clientId === clientId && o.error);

  const end = useRef<HTMLDivElement>(null);
  const count = (view?.messages.length ?? 0) + outgoing.length;
  useEffect(() => {
    end.current?.parentElement?.scrollTo({ top: end.current.offsetTop });
  }, [count, waiting]);

  const retry = () => { setProblem(null); void refresh(); };

  if (!view) {
    return (
      <section className={styles.chat} aria-label="Chat">
        {problem ? <Problem text={problem} retry={problem === GONE ? undefined : retry} /> : (
          <Loading label="Opening the chat…" retry={retry} className={styles.loading}><i className="skeleton" /><i className="skeleton" /><i className="skeleton" /></Loading>
        )}
      </section>
    );
  }
  return (
    <section className={styles.chat} aria-label={`Chat with ${view.brand} delivery`}>
      <header className={styles.header}>
        <span className={styles.avatar}><Icon name="parcel" size={22} /></span>
        <div>
          <h1>{view.brand} delivery</h1>
          <p>Automatic assistant. Our team joins when needed.</p>
        </div>
      </header>

      <div className={styles.messages} role="log" aria-label="Messages" tabIndex={0}>
        {view.messages.length === 0 && <p className={styles.empty}>There are no messages here. We will not contact you about this delivery.</p>}
        {view.messages.map((m, i) => (
          <div key={m.id} className={styles.row}>
            {dayName(m.at) !== (i > 0 ? dayName(view.messages[i - 1]!.at) : '') && <p className={styles.day}>{dayName(m.at)}</p>}
            <Bubble from={m.from} text={m.text} note={clock(m.at)} />
            {failed(m.clientId) && <Failed message={failed(m.clientId)!} retry={send} />}
          </div>
        ))}
        {outgoing.filter((o) => !stored.has(o.clientId)).map((o) => (
          <div key={o.clientId} className={styles.row}>
            <Bubble from="you" text={o.text} note={o.error ? 'Not sent' : 'Sending'} />
            {o.error && <Failed message={o} retry={send} />}
          </div>
        ))}
        {waiting && <p className={styles.typing}><span className="visually-hidden">The assistant is typing</span><i /><i /><i /></p>}
        <div ref={end} />
      </div>

      {(paused || problem) && (
        <div className={styles.state} role="status">{paused ? <Paused resume={resume} /> : <p className="notice bad" role="alert">{problem} <button type="button" className="button" onClick={retry}>Try again</button></p>}</div>
      )}
      {view.quickReplies.length > 0 && !waiting && (
        <div className={styles.quick} role="group" aria-label="Quick answers">
          {view.quickReplies.map((text) => <button key={text} type="button" className="button" lang={langOf(text)} onClick={() => send(text)}>{text}</button>)}
        </div>
      )}
      <Composer send={send} label="Your message" />
    </section>
  );
}

const Bubble = ({ from, text, note }: { from: ChatMessage['from']; text: string; note: string }) => (
  <div className={`${styles.bubble} ${styles[from]}`}>
    {from === 'person' && <strong className={styles.who}><Icon name="person" size={14} /> Delivery team</strong>}
    <span className="visually-hidden">{from === 'you' ? 'You: ' : from === 'assistant' ? 'Assistant: ' : ''}</span>
    <p lang={langOf(text)}>{text}</p>
    <small>{note}</small>
  </div>
);

const Failed = ({ message, retry }: { message: Outgoing; retry: (text: string, clientId: string) => void }) => (
  <p className={styles.failed} role="alert">
    <Icon name="alert" size={16} /> {message.error}
    <button type="button" className="button" onClick={() => retry(message.text, message.clientId)}>Try again</button>
  </p>
);

/** Enter sends, Shift+Enter starts a new line. */
export function Composer({ send, label, disabled = false }: { send: (text: string) => void; label: string; disabled?: boolean }) {
  const [text, setText] = useState('');
  const submit = (event?: FormEvent) => {
    event?.preventDefault();
    if (!text.trim() || disabled) return;
    send(text.trim());
    setText('');
  };
  return (
    <form className={styles.composer} onSubmit={submit}>
      <textarea
        name="message" aria-label={label} placeholder={label} rows={1} maxLength={MAX_LENGTH} value={text} disabled={disabled}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); submit(); } }}
      />
      <button type="submit" className="button primary" disabled={disabled || !text.trim()}><Icon name="send" /> Send</button>
    </form>
  );
}

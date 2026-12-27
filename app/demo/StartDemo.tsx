'use client';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { type FormEvent, useEffect, useState } from 'react';
import { langOf } from '../_ui/lang';
import { RequestError, errorText, request } from '../_ui/request';
import styles from './page.module.css';

const REASONS = [
  ['CUSTOMER_NOT_REACHABLE', 'Nobody could reach you', 'Try: "tomorrow evening"'],
  ['ADDRESS_ISSUE', 'The address was wrong', 'Try: "12 Gandhi Road, near post office, 400021"'],
  ['CUSTOMER_REFUSED', 'The parcel was refused', 'Try: "I never ordered this"'],
  ['COD_NOT_READY', 'The cash was not ready', 'Try: "Can I pay by UPI?"'],
  ['FUTURE_DELIVERY_REQUESTED', 'You asked for another day', 'Try: "kal subah", then "haan but shaam ko"'],
] as const;
const LANGUAGES = [['en', 'English'], ['hinglish', 'Hinglish'], ['hi', 'हिन्दी'], ['ta', 'தமிழ்']] as const;

/** The last demo of this browser. Storage can be blocked, and then there is just no link to it. */
const LAST_DEMO = 'last-demo';
const saveLastDemo = (id: string) => { try { localStorage.setItem(LAST_DEMO, id); } catch {} };
const readLastDemo = () => { try { return localStorage.getItem(LAST_DEMO); } catch { return null; } };

export function StartDemo() {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [limit, setLimit] = useState<{ text: string; minutes: number; lastDemo: string | null } | null>(null);
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    if (!busy) return setSlow(false);
    const timer = setTimeout(() => setSlow(true), 10_000);
    return () => clearTimeout(timer);
  }, [busy]);

  const start = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setBusy(true);
    setProblem(null);
    setLimit(null);
    try {
      const { conversation_id } = await request<{ conversation_id: string }>('/api/demo', { reason: form.get('reason'), language: form.get('language') });
      saveLastDemo(conversation_id);
      router.push(`/demo/${conversation_id}`);
    } catch (error) {
      const minutes = error instanceof RequestError && error.details.retry_in_minutes;
      if (minutes) setLimit({ text: errorText(error), minutes, lastDemo: readLastDemo() });
      else setProblem(errorText(error));
      setBusy(false);
    }
  };

  return (
    <form className={styles.form} onSubmit={start}>
      <fieldset>
        <legend>What went wrong?</legend>
        <div className={styles.choices}>
        {REASONS.map(([value, label, hint], i) => (
          <label key={value} className={styles.choice}>
            <input type="radio" name="reason" value={value} defaultChecked={i === 0} />
            <span><strong>{label}</strong><small>{hint}</small></span>
          </label>
        ))}
        </div>
      </fieldset>
      <fieldset>
        <legend>Language of the first message</legend>
        <div className={`${styles.choices} ${styles.languages}`}>
        {LANGUAGES.map(([value, label], i) => (
          <label key={value} className={styles.choice}>
            <input type="radio" name="language" value={value} defaultChecked={i === 0} />
            <span><strong lang={langOf(label)}>{label}</strong></span>
          </label>
        ))}
        </div>
        <p className={styles.hint}>You can answer in any of the four. The agent follows you.</p>
      </fieldset>
      {problem && <p className="notice bad" role="alert">{problem}</p>}
      {limit && (
        <p className="notice" role="status">
          <span>{limit.text} You can start a new one in {limit.minutes} {limit.minutes === 1 ? 'minute' : 'minutes'}.</span>
          {limit.lastDemo && <Link href={`/demo/${limit.lastDemo}`}>Go on with your last demo</Link>}
          <Link href="/console">Open the console</Link>
        </p>
      )}
      <button className="button primary" disabled={busy}>{busy ? 'Creating a test shipment…' : 'Start the chat'}</button>
      {slow && <p className={`notice ${styles.slow}`} role="status">This takes longer than usual. The delivery system allows 30 requests a minute, so it can take up to a minute. <button type="button" className="button" onClick={() => location.reload()}>Try again</button></p>}
    </form>
  );
}

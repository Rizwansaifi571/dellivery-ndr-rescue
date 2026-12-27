'use client';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import type { ConsoleAction } from '@/src/console/actions';
import { LANGUAGE_NAMES, REASONS, wordsFor } from '@/src/console/labels';
import type { Details } from '@/src/console/queries';
import { NeedsPerson, SourceTag } from '@/app/_ui/Badges';
import { Composer } from '@/app/_ui/Chat';
import { Icon } from '@/app/_ui/Icon';
import { Paused } from '@/app/_ui/Paused';
import { Shipment } from '@/app/_ui/Shipment';
import { Timeline } from '@/app/_ui/Timeline';
import { RequestError, errorText, request } from '@/app/_ui/request';
import { clock, dayName } from '@/app/_ui/time';
import { usePolling } from '@/app/_ui/usePolling';
import styles from './Conversation.module.css';
import { DecisionButtons } from './DecisionButtons';

export function Conversation({ id }: { id: string }) {
  const router = useRouter();
  const [data, setData] = useState<Details | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const url = `/api/console/conversations/${id}`;

  const { paused, resume, refresh } = usePolling(async () => {
    try {
      const fresh = await request<Details | { unchanged: true }>(`${url}?version=${data?.version ?? ''}`);
      if (!('unchanged' in fresh)) setData(fresh);
    } catch (error) {
      if (error instanceof RequestError && error.status === 401) return router.replace('/console/login');
      setProblem(error instanceof RequestError && error.status === 404 ? 'This conversation does not exist.' : errorText(error));
    }
  }, 5_000);

  /** Runs one action and shows its result. Throws on failure, so that a form can stay open. */
  const act = async (action: ConsoleAction) => {
    if (paused) resume();
    setBusy(true);
    setProblem(null);
    try {
      const { note } = await request<{ note?: string }>(url, action);
      if (note === 'saved') setProblem('Saved, but the TMS has not confirmed it yet. The background job will finish it.');
    } finally {
      await refresh();
      setBusy(false);
    }
  };
  const click = (action: ConsoleAction) => act(action).catch((error) => setProblem(errorText(error)));

  if (!data && !problem) return <main key="waiting" className={styles.waiting} role="status"><span className="visually-hidden">Loading the conversation…</span><div className="skeleton" /><div className="skeleton" /><div className="skeleton" /></main>;
  if (!data) {
    return (
      <main className={styles.loading}>
        <p role="alert">{problem}</p>
        <Link href="/console">Back to the list</Link>
      </main>
    );
  }
  return (
    <main className={styles.page}>
      <div className={styles.title}>
        <Link href="/console" className="back"><Icon name="back" /> All chats</Link>
        <h1>{data.awb}</h1>
        <span>{data.brand}, {REASONS[data.reason] ?? wordsFor(data.reason)}, {LANGUAGE_NAMES[data.language] ?? data.language}</span>
        <SourceTag source={data.source} />
        {data.needsHuman && <NeedsPerson />}
        {paused && <Paused resume={resume} />}
      </div>

      <section className={styles.chat} aria-label="Conversation">
        <Messages messages={data.messages} />
        {problem && <p className="notice bad" role="alert">{problem}</p>}
        <Desk data={data} busy={busy} click={click} act={act} />
      </section>

      <div className={styles.side}>
        <section>
          <h2>Customer and order</h2>
          <dl className={styles.facts}>
            <dt>Customer</dt><dd>{data.customer.name ?? 'Unknown'}</dd>
            <dt>Phone</dt><dd>{data.customer.phone}</dd>
            <dt>Address</dt><dd>{data.address}</dd>
            <dt>Order</dt><dd>{data.item}{data.codAmount !== null && `, ₹${data.codAmount} cash on delivery`}</dd>
            <dt>Failed</dt><dd>{dayName(data.attemptedAt)}, {clock(data.attemptedAt)}</dd>
            {data.courierRemark && <><dt>Courier note</dt><dd>{data.courierRemark}</dd></>}
          </dl>
        </section>
        <section>
          <h2>What the agent collected</h2>
          {data.collected.length ? <dl className={styles.facts}>{data.collected.map((c) => <div key={c.label}><dt>{c.label}</dt><dd>{c.value}</dd></div>)}</dl> : <p className={styles.muted}>Nothing yet.</p>}
        </section>
        <section>
          <h2>Shipment in the TMS</h2>
          <Shipment awb={data.awb} shipment={data.shipment} />
          <button type="button" className="button" disabled={busy || !data.mayChange} onClick={() => click({ type: 'refresh' })}><Icon name="refresh" /> Refresh from TMS</button>
        </section>
        <section>
          <h2>Timeline</h2>
          <Timeline entries={data.timeline} />
        </section>
      </div>
    </main>
  );
}

interface DeskProps {
  data: Details;
  busy: boolean;
  click: (action: ConsoleAction) => void;
  act: (action: ConsoleAction) => Promise<void>;
}

/** Everything a person can do. Writing appears only after "Take over", because then the agent is silent. */
function Desk({ data, busy, click, act }: DeskProps) {
  if (!data.mayChange) return <p className="notice"><Icon name="info" /> Demo access can only look at this chat. It can change demo and simulated chats.</p>;
  const handled = data.needsHuman && <button type="button" className="button" disabled={busy} onClick={() => click({ type: 'handled' })}><Icon name="check" /> Mark as handled</button>;
  if (data.optedOut) return <div className={styles.desk}><p className="notice"><Icon name="blocked" /> The customer opted out. Nobody may write to them or change this delivery.</p>{handled}</div>;
  if (data.closed) return <div className={styles.desk}><p className="notice">A newer chat has replaced this one.</p>{handled}</div>;
  if (!data.takenOver) {
    return (
      <div className={styles.desk}>
        <p>The agent answers this chat.</p>
        <button type="button" className="button primary" disabled={busy} onClick={() => click({ type: 'take_over' })}><Icon name="person" /> Take over</button>
        {handled}
      </div>
    );
  }
  return (
    <>
      <div className={styles.desk}>
        <p><strong>A person has this chat.</strong> The agent is silent.</p>
        <button type="button" className="button" disabled={busy} onClick={() => click({ type: 'hand_back' })}>Hand back to the agent</button>
        {handled}
      </div>
      <DecisionButtons data={data} busy={busy} decide={(decision) => act({ type: 'decide', decision })} />
      <Reply act={act} busy={busy} />
    </>
  );
}

function Reply({ act, busy }: Pick<DeskProps, 'act' | 'busy'>) {
  const [failed, setFailed] = useState<{ text: string; clientId: string; why: string } | null>(null);
  const send = async (text: string, clientId: string = crypto.randomUUID()) => {
    setFailed(null);
    await act({ type: 'reply', text, client_id: clientId }).catch((error) => setFailed({ text, clientId, why: errorText(error) }));
  };
  return (
    <>
      {failed && (
        <p className="notice bad" role="alert">
          Not sent: “{failed.text}”. {failed.why}
          <button type="button" className="button" disabled={busy} onClick={() => send(failed.text, failed.clientId)}>Retry</button>
        </p>
      )}
      <Composer send={send} label="Write to the customer" disabled={busy} />
    </>
  );
}

const SENDERS = { customer: 'Customer', agent: 'Agent', human: 'Desk' };

function Messages({ messages }: { messages: Details['messages'] }) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    // In braces: newer browsers return a promise here, and React would take it for a cleanup function.
    box.current?.scrollTo({ top: box.current.scrollHeight });
  }, [messages.length]);
  return (
    <div ref={box} className={styles.messages} role="log" aria-label="Messages" tabIndex={0}>
      {!messages.length && <p className={styles.muted}>No message was sent, because the customer opted out earlier.</p>}
      {messages.map((m) => (
        <div key={m.id} className={`${styles.message} ${styles[m.from]}`}>
          <small><b>{SENDERS[m.from]}</b> {dayName(m.at)}, {clock(m.at)}</small>
          <p>{m.text}</p>
        </div>
      ))}
    </div>
  );
}

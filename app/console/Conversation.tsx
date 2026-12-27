'use client';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import type { ConsoleAction } from '@/src/console/actions';
import { LANGUAGE_NAMES, REASONS, wordsFor } from '@/src/console/labels';
import type { Details } from '@/src/console/queries';
import { SourceTag } from '@/app/_ui/Badges';
import { Composer } from '@/app/_ui/Chat';
import { Icon } from '@/app/_ui/Icon';
import { Paused } from '@/app/_ui/Paused';
import { Loading, Problem } from '@/app/_ui/States';
import { ReadAgain, Ticket } from '@/app/_ui/Ticket';
import { Updates } from '@/app/_ui/Updates';
import { langOf } from '@/app/_ui/lang';
import { RequestError, errorText, request } from '@/app/_ui/request';
import { lastOf } from '@/app/_ui/story';
import { ago, clock, dayName } from '@/app/_ui/time';
import { usePolling } from '@/app/_ui/usePolling';
import styles from './Conversation.module.css';
import { DecisionButtons } from './DecisionButtons';

const GONE = 'This conversation does not exist.';

interface Props {
  id: string;
  /** Chats that were open before appear at once. */
  cache: Map<string, Details>;
  back: () => void;
  /** Something was done here, so the list should not wait for its next refresh. */
  changed: () => void;
}

export function Conversation({ id, cache, back, changed }: Props) {
  const router = useRouter();
  const [data, setData] = useState<Details | null>(cache.get(id) ?? null);
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [showDetails, setShowDetails] = useState(false);
  const url = `/api/console/conversations/${encodeURIComponent(id)}`;

  const { paused, resume, refresh } = usePolling(async () => {
    try {
      const fresh = await request<Details | { unchanged: true }>(`${url}?version=${data?.version ?? ''}`);
      if (!('unchanged' in fresh)) {
        cache.set(id, fresh);
        setData(fresh);
      }
    } catch (error) {
      if (error instanceof RequestError && error.status === 401) return router.replace('/console/login');
      setProblem(error instanceof RequestError && error.status === 404 ? GONE : errorText(error));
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
      changed();
      setBusy(false);
    }
  };
  const click = (action: ConsoleAction) => act(action).catch((error) => setProblem(errorText(error)));
  const retry = () => { setProblem(null); void refresh(); };
  const toInbox = <button type="button" className={`button quiet ${styles.back}`} onClick={back}><Icon name="back" /> Back to inbox</button>;

  if (!data && problem) return <div className={styles.page}>{toInbox}<div className={styles.fill}><Problem text={problem} retry={problem === GONE ? undefined : retry} /></div></div>;
  if (!data) {
    return (
      <Loading label="Loading the conversation…" retry={retry} className={styles.page}>
        <div className={styles.title}><i className="skeleton" /></div>
        <div className={styles.columns}>
          <div className={styles.bones}><i className="skeleton" /><i className="skeleton" /><i className="skeleton" /></div>
          <div className={styles.side}><i className="skeleton" /></div>
        </div>
      </Loading>
    );
  }
  const reviewing = data.takenOver || data.needsHuman;
  return (
    <div className={styles.page}>
      <header className={styles.title}>
        {toInbox}
        <div className={styles.name}>
          <h2>{data.awb}</h2>
          <p>{data.brand}, {(REASONS[data.reason] ?? wordsFor(data.reason)).toLowerCase()}, {LANGUAGE_NAMES[data.language] ?? data.language} <SourceTag source={data.source} /></p>
        </div>
        {paused && <Paused resume={resume} />}
        <button type="button" className={`button ${styles.toggle}`} aria-pressed={showDetails} onClick={() => setShowDetails(!showDetails)}>{showDetails ? 'Chat' : 'Details'}</button>
      </header>
      <div className={styles.columns} data-details={showDetails}>
        <div className={styles.talk}>
          <Messages messages={data.messages} />
          {problem && <p className={`notice bad ${styles.problem}`} role="alert">{problem}</p>}
          <Desk data={data} busy={busy} click={click} act={act} />
        </div>
        <aside className={styles.side} aria-label="Shipment and customer">
          <div>
            <Ticket
              awb={data.awb} shipment={data.shipment} timeline={data.timeline} optedOut={data.optedOut} reviewing={reviewing}
              next={reviewing ? 'A person decides with the customer. Nothing is written to the TMS until then.' : 'The agent asks the customer. Nothing is booked without a clear yes.'}
            />
            <ReadAgain readAt={data.shipment?.readAt} busy={busy || !data.mayChange} read={() => click({ type: 'refresh' })} />
          </div>
          <section>
            <h2>Customer and order</h2>
            <dl className={styles.facts}>
              <dt>Customer</dt><dd>{data.customer.name ?? 'Unknown'}</dd>
              <dt>Phone</dt><dd>{data.customer.phone}</dd>
              <dt>Address</dt><dd>{data.shipment?.address || data.address}</dd>
              <dt>Order</dt><dd>{data.item}{data.codAmount !== null && `, ₹${data.codAmount} cash on delivery`}</dd>
              <dt>Failed</dt><dd>{dayName(data.attemptedAt)}, {clock(data.attemptedAt)}</dd>
              {data.courierRemark && <><dt>Courier note</dt><dd>{data.courierRemark}</dd></>}
            </dl>
          </section>
          {data.collected.length > 0 && <section><h2>What the agent collected</h2><Collected data={data} /></section>}
          <Updates timeline={data.timeline} />
        </aside>
      </div>
    </div>
  );
}

const Collected = ({ data }: { data: Details }) => (
  <dl className={styles.facts}>{data.collected.map((c) => <div key={c.label}><dt>{c.label}</dt><dd lang={langOf(c.value)}>{c.value}</dd></div>)}</dl>
);

interface DeskProps {
  data: Details;
  busy: boolean;
  click: (action: ConsoleAction) => void;
  act: (action: ConsoleAction) => Promise<void>;
}

/** Everything a person can do. Writing appears only after "Take over", because then the agent is silent. */
function Desk({ data, busy, click, act }: DeskProps) {
  if (!data.mayChange) return <div className={styles.closed}><p><Icon name="info" /> Demo access can only look at this chat. It can change demo and simulated chats.</p></div>;
  const handled = data.needsHuman && <button type="button" className="button quiet" disabled={busy} onClick={() => click({ type: 'handled' })}><Icon name="check" /> Mark as handled</button>;
  if (data.optedOut) return <div className={styles.closed}><p><Icon name="blocked" /> The customer opted out. Nobody may write to them or change this delivery.</p>{handled}</div>;
  if (data.closed) return <div className={styles.closed}><p><Icon name="replaced" /> A newer chat has replaced this one.</p>{handled}</div>;
  const takeOver = (main: boolean) => (
    <button type="button" className={`button ${main ? 'primary' : ''}`} data-take-over disabled={busy} onClick={() => click({ type: 'take_over' })}><Icon name="person" /> Take over <kbd aria-hidden="true">T</kbd></button>
  );
  const since = lastOf(data.timeline, 'app', 'needs_human');
  if (data.needsHuman && !data.takenOver) {
    return (
      <section className={styles.needs} aria-label="Needs a person">
        <h3><i /> Needs a person{since && <time dateTime={since.at}>since {ago(since.at)}</time>}</h3>
        <p>{since?.detail ?? 'The agent stopped and asked for help.'}</p>
        {data.collected.length > 0 && <div className={styles.collected}><h4>What the agent collected</h4><Collected data={data} /></div>}
        <div className={styles.actions}>{takeOver(true)}{handled}</div>
      </section>
    );
  }
  if (!data.takenOver) return <div className={styles.bar}><p>The agent answers this chat.</p>{takeOver(false)}</div>;
  const taken = lastOf(data.timeline, 'app', 'human_took_over');
  return (
    <>
      <div className={styles.bar}>
        <p>{taken ? <><strong>{taken.text.replace(' the chat', '')}</strong>, {ago(taken.at)}.</> : <strong>A person has this chat.</strong>} The agent is silent.</p>
        <button type="button" className="button quiet" disabled={busy} onClick={() => click({ type: 'hand_back' })}>Hand back to the agent</button>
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
        <p className={`notice bad ${styles.problem}`} role="alert">
          Not sent: “{failed.text}”. {failed.why}
          <button type="button" className="button" disabled={busy} onClick={() => send(failed.text, failed.clientId)}>Try again</button>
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
      {messages.map((m, i) => (
        <div key={m.id} className={`${styles.message} ${styles[m.from]}`}>
          {dayName(m.at) !== (i ? dayName(messages[i - 1]!.at) : '') && <p className={styles.day}>{dayName(m.at)}</p>}
          <p className={styles.text} lang={langOf(m.text)}>{m.text}</p>
          <small>{SENDERS[m.from]}, {clock(m.at)}</small>
        </div>
      ))}
    </div>
  );
}

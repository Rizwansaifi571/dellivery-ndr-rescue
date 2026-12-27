'use client';
import Link from 'next/link';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { DemoView } from '@/src/demo';
import { Call } from '@/app/_ui/Call';
import { Chat } from '@/app/_ui/Chat';
import { Icon } from '@/app/_ui/Icon';
import { Shipment } from '@/app/_ui/Shipment';
import { Timeline } from '@/app/_ui/Timeline';
import { errorText, request } from '@/app/_ui/request';
import { Brand } from '@/app/_ui/Brand';
import styles from './DemoScreen.module.css';

/** The customer's phone on the left, what happens behind it on the right. On a phone they are two tabs. */
export function DemoScreen({ id }: { id: string }) {
  const [demo, setDemo] = useState<DemoView | null>(null);
  const [tab, setTab] = useState<'chat' | 'behind'>('chat');
  const [calling, setCalling] = useState(false);
  const startCall = () => { setCalling(true); setTab('chat'); };
  return (
    <main className={styles.page}>
      <nav className={`on-ink ${styles.bar}`} aria-label="Demo">
        <Brand />
        <Link href="/demo" className="back"><Icon name="back" /> New demo</Link>
        <div className={styles.tabs}>
          <button type="button" className="button" aria-pressed={tab === 'chat'} onClick={() => setTab('chat')}>{calling ? 'Call' : 'Chat'}</button>
          <button type="button" className="button" aria-pressed={tab === 'behind'} onClick={() => setTab('behind')}>Behind the scenes</button>
        </div>
        <Link prefetch={false} href={`/console/${id}`} className={styles.console}>Open in the ops console <Icon name="next" /></Link>
      </nav>
      {calling && <div className={styles.phone} data-shown={tab === 'chat'}><Call id={id} close={() => setCalling(false)} /></div>}
      {/* Stays in the page during a call, because it also loads the panel on the right. */}
      <div className={styles.phone} data-shown={tab === 'chat'} hidden={calling}><Chat<DemoView> id={id} readUrl={`/api/demo/${id}`} onData={setDemo} /></div>
      <aside className={styles.panel} data-shown={tab === 'behind'} aria-label="Behind the scenes">
        {demo ? <Panel id={id} demo={demo} startCall={calling ? null : startCall} /> : <Loading />}
      </aside>
    </main>
  );
}

/** The same shape as the panel, so nothing jumps when the data arrives. */
const Loading = () => (
  <div className={styles.loading} role="status">
    <span className="visually-hidden">Loading the shipment…</span>
    <div className="skeleton" /><div className="skeleton" /><div className="skeleton" />
  </div>
);

function Panel({ id, demo, startCall }: { id: string; demo: DemoView; startCall: (() => void) | null }) {
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const step = useCallback(async (name: 'reminder' | 'handover' | 'refresh') => {
    setBusy(true);
    try {
      await request(`/api/demo/${id}`, { step: name });
      setProblem(null);
    } catch (error) {
      setProblem(errorText(error));
    } finally {
      setBusy(false);
    }
  }, [id]);

  // After a write, read the shipment back once, so that the TMS's own entry appears in the timeline.
  const lastWrite = demo.timeline.findLast((t) => t.type.startsWith('write_confirmed'))?.id ?? 0;
  const seen = useRef(lastWrite);
  useEffect(() => {
    if (lastWrite > seen.current) void step('refresh');
    seen.current = lastWrite;
  }, [lastWrite, step]);

  const answered = demo.timeline.some((t) => t.type === 'customer_message');
  const stops: [name: string, reached: boolean][] = [['Delivery failed', true], ['Customer answers', answered], ['TMS confirms', lastWrite > 0]];
  return (
    <>
      <section className={styles.shipment}>
        <div className={styles.head}>
          <h2>Shipment in the delivery system</h2>
          <button type="button" className="button" disabled={busy} onClick={() => step('refresh')}><Icon name="refresh" /> Read it again</button>
        </div>
        <ol className={styles.route}>
          {stops.map(([name, reached]) => (
            <li key={name} data-reached={reached}><span className={styles.stop}>{reached && <Icon name="check" size={14} />}</span>{name}<span className="visually-hidden">{reached ? ', done' : ', not yet'}</span></li>
          ))}
        </ol>
        <Shipment awb={demo.awb} shipment={demo.shipment} />
      </section>
      <section className={styles.skip}>
        <h2>What if you do not answer?</h2>
        <p className={styles.muted}>The agent waits 30 minutes, reminds you once, waits again and then calls a person. Skip the waiting here:</p>
        <div className={styles.steps}>
          <button type="button" className="button" disabled={busy || demo.canSkip !== 'reminder'} onClick={() => step('reminder')}>No reply: send the reminder now</button>
          <button type="button" className="button" disabled={busy || !startCall || demo.canSkip !== 'handover'} onClick={() => step('handover')}>Still no reply</button>
          <button type="button" className="button" disabled={!startCall || !demo.canCall} onClick={startCall ?? undefined}><Icon name="phone" /> Call the customer</button>
        </div>
        <p className={styles.muted}>The call rings in this page. It stands in for a phone provider, and is possible after the reminder.</p>
        {!demo.canSkip && !demo.canCall && <p className={styles.muted}>{demo.withPerson ? 'A person has this chat now.' : 'Not possible any more: you have answered, or a person was called.'}</p>}
      </section>
      {problem && <p className="notice bad" role="alert">{problem}</p>}
      <section className={styles.timeline}>
        <h2>Timeline</h2>
        <Timeline entries={demo.timeline} />
      </section>
    </>
  );
}

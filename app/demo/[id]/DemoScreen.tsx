'use client';
import Link from 'next/link';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { DemoView } from '@/src/demo';
import { Call } from '@/app/_ui/Call';
import { Chat } from '@/app/_ui/Chat';
import { Icon } from '@/app/_ui/Icon';
import { SiteHeader } from '@/app/_ui/SiteHeader';
import { Loading } from '@/app/_ui/States';
import { ReadAgain, Ticket } from '@/app/_ui/Ticket';
import { Updates } from '@/app/_ui/Updates';
import { errorText, request } from '@/app/_ui/request';
import { withPerson } from '@/app/_ui/story';
import styles from './DemoScreen.module.css';

/** The customer's phone on the left, what happens behind it on the right. On a phone they are two tabs. */
export function DemoScreen({ id }: { id: string }) {
  const [demo, setDemo] = useState<DemoView | null>(null);
  const [tab, setTab] = useState<'chat' | 'behind'>('chat');
  const [calling, setCalling] = useState(false);
  const startCall = () => { setCalling(true); setTab('chat'); };
  return (
    <main className={styles.page}>
      <SiteHeader current="/demo" />
      <div className={`on-ink ${styles.tabs}`} role="group" aria-label="Show">
        <button type="button" className="button" aria-pressed={tab === 'chat'} onClick={() => setTab('chat')}>{calling ? 'Call' : 'Chat'}</button>
        <button type="button" className="button" aria-pressed={tab === 'behind'} onClick={() => setTab('behind')}>Behind the scenes</button>
      </div>
      {calling && <div className={styles.phone} data-shown={tab === 'chat'}><Call id={id} close={() => setCalling(false)} /></div>}
      {/* Stays in the page during a call, because it also loads the panel on the right. */}
      <div className={styles.phone} data-shown={tab === 'chat'} hidden={calling}><Chat<DemoView> id={id} readUrl={`/api/demo/${id}`} onData={setDemo} /></div>
      <aside className={styles.panel} data-shown={tab === 'behind'} aria-label="Behind the scenes">
        {demo ? <Panel id={id} demo={demo} startCall={calling ? null : startCall} /> : <Loading label="Loading the shipment…" className={styles.loading}><i className="skeleton" /><i className="skeleton" /></Loading>}
      </aside>
    </main>
  );
}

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

  const reviewing = demo.withPerson || withPerson(demo.timeline);
  const next = reviewing ? 'The delivery team reads this chat and answers here.'
    : demo.canSkip === 'handover' ? 'The one reminder is sent. If you still do not answer, a person takes over.'
    : demo.canSkip === 'reminder' ? 'Answer the agent in the chat. If you do not, it reminds you once after 30 minutes.'
    : 'The agent waits for your answer. Nothing is booked without a clear yes.';
  return (
    <div className={styles.column}>
      <div>
        <Ticket awb={demo.awb} shipment={demo.shipment} timeline={demo.timeline} reviewing={reviewing} next={next} />
        <ReadAgain readAt={demo.shipment?.readAt} busy={busy} read={() => void step('refresh')} />
      </div>
      {problem && <p className="notice bad" role="alert">{problem}</p>}
      {(demo.canSkip || demo.canCall) && (
        <section className={styles.skip}>
          <h2>What if you do not answer?</h2>
          <p>Skip the waiting time here. The call rings in this page. This browser call stands in for a phone provider, and is possible after the reminder.</p>
          <div className={styles.steps}>
            <button type="button" className="button" disabled={busy || demo.canSkip !== 'reminder'} onClick={() => step('reminder')}>No reply: send the reminder now</button>
            <button type="button" className="button" disabled={busy || !startCall || demo.canSkip !== 'handover'} onClick={() => step('handover')}>Still no reply</button>
            <button type="button" className="button" disabled={!startCall || !demo.canCall} onClick={startCall ?? undefined}><Icon name="phone" /> Call the customer</button>
          </div>
        </section>
      )}
      <Updates timeline={demo.timeline} />
      <div className={styles.steps}>
        <Link prefetch={false} href={`/console/${id}`} className={`button primary ${styles.console}`}>See it in the console</Link>
        <Link href="/demo" className="button">Try another case</Link>
        <p className={styles.sandbox}>Sandbox data. No real customer is contacted.</p>
      </div>
    </div>
  );
}

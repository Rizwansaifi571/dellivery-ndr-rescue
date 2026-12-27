'use client';
import { useEffect, useRef } from 'react';
import type { Metrics } from '@/src/console/metrics';
import type { Overview } from '@/src/console/queries';
import { SOURCE_NAMES } from '@/src/console/labels';
import { Icon } from '@/app/_ui/Icon';
import { duration } from '@/app/_ui/time';
import styles from './Numbers.module.css';

const share = (part: number, whole: number) => (whole ? Math.round((part / whole) * 100) : 0);
const percent = (part: number, whole: number) => (whole ? `${share(part, whole)}%` : '–');
const rupees = (n: number) => `₹${n.toFixed(2)}`;
const time = (seconds: number | null) => (seconds === null ? '–' : duration(seconds));

/** The four numbers that a desk looks at. No trend, because there is no earlier period to compare with. */
export function Numbers({ metrics: m, more }: { metrics: Metrics | null; more: () => void }) {
  const numbers: [label: string, value: string, note: string][] = m ? [
    ['Contacted', `${m.contacted}`, `${m.replied} replied`],
    ['Rescued', percent(m.rescued, m.contacted), 'leading indicator'],
    ['Needs a person', `${m.needsHuman}`, 'waiting now'],
    ['Cost per rescue', m.rsPerRescue === null ? '–' : rupees(m.rsPerRescue), 'messaging is assumed'],
  ] : [['Contacted', '', ''], ['Rescued', '', ''], ['Needs a person', '', ''], ['Cost per rescue', '', '']];
  return (
    <section className={styles.strip} aria-label="Numbers" aria-busy={!m}>
      <dl>
        {numbers.map(([label, value, note]) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd><strong>{value}</strong> <small>{note}</small></dd>
            {label === 'Rescued' && <dd className={styles.progress} aria-hidden="true"><i style={{ width: `${m ? share(m.rescued, m.contacted) : 0}%` }} /></dd>}
          </div>
        ))}
      </dl>
      <button type="button" className="button quiet" onClick={more}>More metrics <Icon name="next" size={16} /></button>
    </section>
  );
}

/** All numbers, each with its exact formula. The SQL is in src/console/metrics.ts. */
export function MoreMetrics({ open, close, metrics: m, mix }: { open: boolean; close: () => void; metrics: Metrics | null; mix: Overview['mix'] }) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    if (open && !dialog.current?.open) dialog.current?.showModal();
    if (!open) dialog.current?.close();
  }, [open]);
  const sources = Object.entries(mix).sort((a, b) => b[1]! - a[1]!);
  const funnel: [label: string, chats: number, formula: string][] = m ? [
    ['Contacted', m.contacted, 'Chats with at least one message from the agent.'],
    ['Replied', m.replied, 'Contacted chats with at least one customer message.'],
    ['Resolved', m.resolved, 'Contacted chats with at least one confirmed TMS write: re-attempt, address, prepaid or return.'],
    ['Rescued', m.rescued, 'Contacted chats with a confirmed re-attempt, address fix or prepaid switch, whose parcel is not marked as a return now. This is an early sign, not proof of delivery.'],
  ] : [];
  const others: [label: string, value: string, formula: string][] = m ? [
    ['Needs a person', `${m.needsHuman}`, 'Contacted chats that wait for a person right now.'],
    ['RTO confirmed', `${m.returned}`, 'Contacted chats whose shipment is a confirmed return now, whether we or somebody else confirmed it.'],
    ['Opted out', `${m.optedOut}`, 'Contacted chats whose customer said STOP.'],
    ['Time to resolve, from the first message', time(m.secondsFromFirstMessage), 'Median of: first confirmed TMS write − our first message. Resolved chats only.'],
    ['Time to resolve, from the failed attempt', time(m.secondsFromFailedAttempt), 'Median of: first confirmed TMS write − failed delivery attempt. Resolved chats only.'],
    ['Cost per rescue, messaging is assumed', m.rsPerRescue === null ? '–' : rupees(m.rsPerRescue),
      `(AI ${rupees(m.llmRs)} + messages ${rupees(m.messagingRs)}) ÷ rescued shipments. AI: real token counts × list price. Messages: contacted chats × an ASSUMED price per chat.`],
  ] : [];
  return (
    <dialog ref={dialog} className={styles.panel} aria-labelledby="metrics-title" onClose={() => { if (open) close(); }} onClick={(e) => { if (e.target === dialog.current) close(); }}>
      <div className={styles.body}>
        <header>
          <h2 id="metrics-title">Metrics</h2>
          <button type="button" className="button quiet" aria-label="Close" onClick={close}><Icon name="close" /></button>
        </header>
        <h3>From contact to rescue</h3>
        <dl className={styles.bars}>
          {funnel.map(([label, chats, formula]) => (
            <div key={label}>
              <dt>{label}</dt>
              <dd className={styles.value}><strong>{chats}</strong> {percent(chats, m!.contacted)}</dd>
              <dd className={styles.track} aria-hidden="true"><i style={{ width: `${m!.contacted ? (chats / m!.contacted) * 100 : 0}%` }} /></dd>
              <dd className={styles.formula}>{formula}</dd>
            </div>
          ))}
        </dl>
        <p className={styles.hint}>Share of contacted chats. Rescued is a leading indicator: the sandbox never reports whether a parcel was delivered.</p>
        <h3>Other numbers</h3>
        <dl className={styles.others}>
          {others.map(([label, value, formula]) => (
            <div key={label}><dt>{label}</dt><dd className={styles.value}><strong>{value}</strong></dd><dd className={styles.formula}>{formula}</dd></div>
          ))}
        </dl>
        <h3>Where these chats come from</h3>
        <dl className={styles.mix}>{sources.map(([source, n]) => <div key={source}><dt>{SOURCE_NAMES[source as keyof typeof SOURCE_NAMES]}</dt><dd>{n}</dd></div>)}</dl>
        <p className={styles.hint}>None of them are real customers. All of it is sandbox data. Filter by source or period to see the numbers of one group.</p>
      </div>
    </dialog>
  );
}

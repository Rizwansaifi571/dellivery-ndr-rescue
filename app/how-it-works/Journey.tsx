'use client';
import { useState } from 'react';
import { Icon } from '../_ui/Icon';
import styles from './Journey.module.css';

/** Which way something travels in a step. "lost" starts at the TMS and never arrives. */
type Travel = 'tms-app' | 'app-customer' | 'customer-app' | 'app-tms' | 'lost' | 'app-app';
interface Step {
  id: string;
  name: string;
  says: string;
  travel: Travel;
  onlyWhenLost?: boolean;
}

/** The order is the one of the real code: src/agent/service.ts, then src/writeback/service.ts. */
const STEPS: Step[] = [
  { id: 'failed', name: 'Failed delivery', says: 'The courier could not deliver. The delivery system (TMS) reports it.', travel: 'tms-app' },
  { id: 'message', name: 'Message', says: 'The agent writes first, in the customer’s language.', travel: 'app-customer' },
  { id: 'understand', name: 'Understand', says: 'Our rules turn the answer into a date and a time. An AI helps only if the rules find nothing.', travel: 'customer-app' },
  { id: 'check', name: 'Check', says: 'Code checks the slot, then asks for a clear yes.', travel: 'app-customer' },
  { id: 'yes', name: 'Customer says yes', says: 'Without this yes, nothing is written.', travel: 'customer-app' },
  { id: 'write', name: 'Write to TMS', says: 'The decision is saved first, then sent with its own key.', travel: 'app-tms' },
  { id: 'lost', name: 'Reply lost', says: 'The TMS booked it, but its reply never arrives. We do not know that yet.', travel: 'lost', onlyWhenLost: true },
  { id: 'read', name: 'Read first', says: 'We never send again blindly. We read the shipment, and the booking is already there.', travel: 'app-tms', onlyWhenLost: true },
  { id: 'confirmed', name: 'Confirmed', says: 'Only now the customer hears “confirmed”.', travel: 'app-customer' },
];

export function Journey({ children }: { children: React.ReactNode }) {
  const [current, setCurrent] = useState('failed');
  const [lost, setLost] = useState(false);
  const steps = STEPS.filter((s) => lost || !s.onlyWhenLost);
  const at = steps.findIndex((s) => s.id === current);
  const step = steps[at]!;
  /** Has this step happened already, or is it happening now? */
  const since = (id: string) => at >= 0 && STEPS.findIndex((s) => s.id === id) <= STEPS.indexOf(step);
  const go = (index: number) => setCurrent(steps[index]!.id);
  const flip = () => {
    if (step.onlyWhenLost) setCurrent('write');
    setLost(!lost);
  };

  return (
    <div className={styles.journey}>
      <div className={styles.top}>
        {children}
        <label className={styles.switch}>
          <input type="checkbox" role="switch" checked={lost} onChange={flip} />
          <span className={styles.track} aria-hidden="true" />
          <span><strong>TMS reply gets lost</strong><small>{lost ? 'Two more stops after “Write to TMS”. Still one booking.' : 'Switch it on to see how we avoid a double booking.'}</small></span>
        </label>
      </div>
      <ol className={styles.route} style={{ '--done': steps.length > 1 ? at / (steps.length - 1) : 0, '--count': steps.length } as React.CSSProperties}>
        {steps.map((s, i) => (
          <li key={s.id} data-state={i < at ? 'done' : i === at ? 'now' : 'next'} data-lost={s.onlyWhenLost}>
            <button type="button" aria-current={i === at ? 'step' : undefined} onClick={() => go(i)}>
              <span className={styles.stop}>{i < at && <Icon name="check" size={14} />}</span>{s.name}
            </button>
          </li>
        ))}
      </ol>

      <div className={styles.says}>
        <p role="status"><strong>{step.name}.</strong> {step.says}</p>
        <div className={styles.move}>
          <button type="button" className="button" disabled={at === 0} onClick={() => go(at - 1)}><Icon name="back" /> Back</button>
          {at < steps.length - 1
            ? <button type="button" className="button primary" onClick={() => go(at + 1)}>Next <Icon name="next" /></button>
            : <button type="button" className="button primary" onClick={() => go(0)}><Icon name="refresh" /> Start again</button>}
        </div>
      </div>

      <div className={styles.stage}>
        <section className={styles.lane} data-active={step.travel.includes('customer')} aria-label="Customer">
          <h2><Icon name="person" /> Customer</h2>
          <ol className={styles.chat}>
            <Say when={since('message')}>Hum aapka Kurta dene aaye the, par aapse baat nahi ho payi. Kis din aur kis time aayein?</Say>
            <Say when={since('understand')} mine>kal shaam ko</Say>
            <Say when={since('check')}>Delivery kal, Mangalvaar 29 Dec, shaam. Book kar doon?</Say>
            <Say when={since('yes')} mine>haan</Say>
            <Say when={since('confirmed')}>Confirm ho gaya!</Say>
          </ol>
        </section>

        <Wire key={`left ${step.id}`} travel={step.travel} side="customer" />

        <section className={styles.lane} data-active aria-label="Our app">
          <h2><Icon name="parcel" /> Our app</h2>
          <ul className={styles.work}>
            <Work when>New failed delivery</Work>
            <Work when={since('understand')}>“kal shaam” is Tue 29 Dec, evening</Work>
            <Work when={since('check')}>Not a Sunday, within 3 days, slot still open</Work>
            <Work when={since('yes')}>Clear yes to exactly this slot</Work>
            <Work when={since('write')}>Decision saved, sent 1 time</Work>
            {lost && <Work when={since('lost')} unknown={current === 'lost'}>{current === 'lost' ? 'No reply. Booked or not?' : 'The reply was lost'}</Work>}
            {lost && <Work when={since('read')}>Read the shipment: already booked, not sent again</Work>}
          </ul>
        </section>

        <Wire key={`right ${step.id}`} travel={step.travel} side="tms" />

        <section className={styles.lane} data-active={step.travel.includes('tms') || step.travel === 'lost'} aria-label="Delivery system, TMS">
          <h2><Icon name="system" /> Delivery system (TMS)</h2>
          <div className={styles.shipment} data-booked={since('write')} key={String(since('write'))}>
            <strong>{since('write') ? 'Re-attempt scheduled' : 'Failed delivery'}</strong>
            <span>{since('write') ? 'Tue 29 Dec, evening' : 'Customer not reachable'}</span>
          </div>
          <p className={styles.count}><b>{since('write') ? 1 : 0}</b> booking{since('write') ? '' : 's'}</p>
          <ul className={styles.work}>
            <Work when>Delivery attempt failed</Work>
            <Work when={since('write')}>Re-attempt scheduled, once</Work>
          </ul>
        </section>
      </div>
    </div>
  );
}

/** What has not happened yet is already there as an outline, so a step fills its place and nothing moves. */
const Later = () => <span className="visually-hidden">Not yet: </span>;
const Say = ({ when, mine, children }: { when: boolean; mine?: boolean; children: string }) => (
  <li className={mine ? styles.mine : undefined} data-later={!when}>{!when && <Later />}<span lang="hi-Latn">{children}</span></li>
);
const Work = ({ when, unknown, children }: { when: boolean; unknown?: boolean; children: React.ReactNode }) => (
  <li data-later={!when} className={unknown ? styles.unknown : undefined}><Icon name={unknown ? 'alert' : when ? 'check' : 'clock'} size={16} /><span>{!when && <Later />}{children}</span></li>
);

/** The line between two lanes, with a parcel that moves once per step. */
function Wire({ travel, side }: { travel: Travel; side: 'customer' | 'tms' }) {
  const used = side === 'customer' ? travel.includes('customer') : travel.includes('tms') || travel === 'lost';
  const direction = travel === 'app-customer' || travel === 'tms-app' || travel === 'lost' ? 'back' : 'forward';
  return <span className={styles.wire} data-used={used} data-direction={direction} data-lost={travel === 'lost' && side === 'tms'} aria-hidden="true"><i /></span>;
}

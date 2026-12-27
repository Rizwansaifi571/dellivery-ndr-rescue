'use client';
import { type ReactNode, useRef } from 'react';
import { PAYMENT_MODES, TMS_STATUSES, wordsFor } from '@/src/console/labels';
import type { TimelineEntry } from '@/src/console/timeline';
import { Icon, type IconName } from './Icon';
import styles from './Ticket.module.css';
import { bookedOnce, earlierSlot, failureReason, lastOf, slotParts } from './story';
import { ago } from './time';

interface Props {
  awb: string;
  shipment: { status: string; paymentMode: string; nextAttempt: string | null; address?: string; optedOut?: boolean; readAt: string } | null;
  timeline: TimelineEntry[];
  optedOut?: boolean;
  /** One line about what happens next, shown until the TMS has confirmed something. */
  next: string;
  reviewing: boolean;
}
type Card = { look: string; head: string; icon: IconName; title: ReactNode; text?: ReactNode };

/**
 * The shipment as the TMS last showed it to us. A dark ticket means that the TMS has confirmed a result. Until then a light
 * card says what failed and what happens next.
 */
export function Ticket({ awb, shipment: s, timeline, optedOut = s?.optedOut, next, reviewing }: Props) {
  const card = s && confirmed(s, timeline, optedOut);
  const state = card ? `${card.look} ${s.nextAttempt} ${s.paymentMode} ${optedOut}` : 'open';
  const first = useRef<string | null>(null);
  if (s) first.current ??= state;
  if (!card) {
    return (
      <section className={styles.open} data-look="open" role="status">
        <h2>{reviewing ? 'A person is reviewing this' : 'Delivery attempt failed'}</h2>
        <dl>
          <div><dt>Reason</dt><dd>{failureReason(timeline) ?? 'Not known'}</dd></div>
          <div><dt>AWB</dt><dd>{awb}</dd></div>
          {s && <div><dt>Payment</dt><dd>{PAYMENT_MODES[s.paymentMode] ?? wordsFor(s.paymentMode)}</dd></div>}
        </dl>
        <p><b>What happens next</b> {next}</p>
      </section>
    );
  }
  const once = s!.nextAttempt && card.look === 'booked' && bookedOnce(timeline, s!.nextAttempt);
  return (
    // The key plays the entrance again when the TMS shows a new result. On the first look nothing moves.
    <section key={state} className={`on-ink ${styles.ticket}`} data-look={card.look} data-changed={state !== first.current} role="status">
      <div className={styles.head}>
        <p><Icon name={card.icon} /> {card.head}</p>
        {once && <span className={styles.once}><Icon name="check" size={14} /> Booked once</span>}
      </div>
      <div className={styles.main}>{card.title}{card.text && <p className={styles.text}>{card.text}</p>}</div>
      <dl>
        <div><dt>AWB</dt><dd>{awb}</dd></div>
        <div><dt>Payment</dt><dd>{PAYMENT_MODES[s!.paymentMode] ?? wordsFor(s!.paymentMode)}</dd></div>
        {card.look === 'booked' && lastOf(timeline, 'tms', 'ADDRESS_UPDATED') && <div><dt>Address</dt><dd>Updated</dd></div>}
        {optedOut && card.look !== 'stopped' && <div><dt>Messages</dt><dd>Opted out</dd></div>}
      </dl>
    </section>
  );
}

function confirmed(s: NonNullable<Props['shipment']>, timeline: TimelineEntry[], optedOut?: boolean): Card | null {
  if (s.status === 'RTO_CONFIRMED') return { look: 'returned', head: 'Confirmed in the TMS', icon: 'replaced', title: <h2>Return confirmed</h2>, text: 'The parcel goes back to the seller. No new delivery is planned.' };
  if (s.status === 'REATTEMPT_SCHEDULED') return { look: 'booked', head: 'Confirmed in the TMS', icon: 'check', title: <Slot slot={s.nextAttempt} timeline={timeline} /> };
  if (optedOut) return { look: 'stopped', head: 'Confirmed in the TMS', icon: 'blocked', title: <h2>Opted out</h2>, text: 'The customer gets no more messages about this delivery.' };
  if (s.paymentMode === 'PREPAID_PENDING') return { look: 'prepaid', head: 'Confirmed in the TMS', icon: 'card', title: <h2>Payment link sent</h2>, text: 'The order is switched to online payment. No new delivery slot is booked yet.' };
  if (lastOf(timeline, 'tms', 'ADDRESS_UPDATED')) return { look: 'address', head: 'Confirmed in the TMS', icon: 'pin', title: <h2>Address updated</h2>, text: s.address ?? 'The courier has the corrected address. No new delivery slot is booked yet.' };
  if (s.status === 'NDR') return null;
  return { look: 'other', head: 'Status in the TMS', icon: 'info', title: <h2>{TMS_STATUSES[s.status] ?? wordsFor(s.status)}</h2> };
}

function Slot({ slot, timeline }: { slot: string | null; timeline: TimelineEntry[] }) {
  const parts = slot && slotParts(slot);
  if (!parts) return <h2>Re-attempt scheduled{slot && `, ${slot}`}</h2>;
  const earlier = earlierSlot(timeline, slot);
  return (
    <>
      {earlier && <p className={styles.earlier}><span className="visually-hidden">Before: </span><del>{earlier}</del></p>}
      <h2>{parts.weekday}<br />{parts.date}</h2>
      <p className={styles.slot}>{wordsFor(parts.time)}</p>
    </>
  );
}

/** When the shipment was read, and a way to read it again. */
export const ReadAgain = ({ readAt, busy, read }: { readAt?: string; busy: boolean; read: () => void }) => (
  <p className={styles.read}>
    <span>{readAt ? `Read from the TMS, ${ago(readAt)}` : 'Not read from the TMS yet'}</span>
    <button type="button" className="button quiet" disabled={busy} onClick={read}><Icon name="refresh" size={16} /> Read it again</button>
  </p>
);

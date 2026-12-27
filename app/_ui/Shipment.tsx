'use client';
import { useRef } from 'react';
import { PAYMENT_MODES, TMS_STATUSES, wordsFor } from '@/src/console/labels';
import { Icon, type IconName } from './Icon';
import styles from './Shipment.module.css';
import { clock, dayName } from './time';

interface Props {
  awb: string;
  shipment: { status: string; paymentMode: string; nextAttempt: string | null; address?: string; optedOut?: boolean; readAt: string } | null;
}

const LOOKS: Record<string, [icon: IconName, look: string]> = { NDR: ['alert', 'open'], REATTEMPT_SCHEDULED: ['check', 'booked'], RTO_CONFIRMED: ['replaced', 'returned'] };

/** The shipment as the TMS last showed it to us. If it changes while somebody is looking, the change is highlighted once. */
export function Shipment({ awb, shipment: s }: Props) {
  const state = s && [s.status, s.nextAttempt, s.paymentMode, s.address, s.optedOut].join();
  const first = useRef(state);
  first.current ??= state;
  if (!s) return <p className={styles.muted}>{awb}: not read from the TMS yet.</p>;
  const [icon, look] = LOOKS[s.status] ?? ['info', 'returned'];
  return (
    <>
      <div className={styles.status} data-look={look} data-changed={state !== first.current} key={state} role="status">
        <span className={styles.icon}><Icon name={icon} size={24} /></span>
        <p><strong>{TMS_STATUSES[s.status] ?? wordsFor(s.status)}</strong>{s.nextAttempt && <span>{s.nextAttempt}</span>}</p>
      </div>
      <dl className={styles.list}>
        <div><dt>AWB</dt><dd>{awb}</dd></div>
        <div><dt>Payment</dt><dd>{PAYMENT_MODES[s.paymentMode] ?? wordsFor(s.paymentMode)}</dd></div>
        {s.address && <div className={styles.wide}><dt>Address</dt><dd>{s.address}</dd></div>}
        {s.optedOut && <div><dt>Messages</dt><dd><strong>Customer opted out</strong></dd></div>}
        <div><dt>Last read</dt><dd>{dayName(s.readAt)}, {clock(s.readAt)}</dd></div>
      </dl>
    </>
  );
}

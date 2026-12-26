import { PAYMENT_MODES, TMS_STATUSES, wordsFor } from '@/src/console/labels';
import styles from './Shipment.module.css';
import { clock, dayName } from './time';

interface Props {
  awb: string;
  shipment: { status: string; paymentMode: string; nextAttempt: string | null; address?: string; optedOut?: boolean; readAt: string } | null;
}

/** The shipment as the TMS last showed it to us. */
export function Shipment({ awb, shipment: s }: Props) {
  if (!s) return <p className={styles.muted}>{awb}: not read from the TMS yet.</p>;
  return (
    <dl className={styles.list}>
      <dt>AWB</dt><dd>{awb}</dd>
      <dt>Status</dt><dd><strong>{TMS_STATUSES[s.status] ?? wordsFor(s.status)}</strong></dd>
      {s.nextAttempt && <><dt>Next attempt</dt><dd><strong>{s.nextAttempt}</strong></dd></>}
      <dt>Payment</dt><dd>{PAYMENT_MODES[s.paymentMode] ?? wordsFor(s.paymentMode)}</dd>
      {s.address && <><dt>Address</dt><dd>{s.address}</dd></>}
      {s.optedOut && <><dt>Messages</dt><dd><strong>Customer opted out</strong></dd></>}
      <dt>Last read</dt><dd>{dayName(s.readAt)}, {clock(s.readAt)}</dd>
    </dl>
  );
}

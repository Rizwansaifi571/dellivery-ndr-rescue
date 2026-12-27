import type { Metrics } from '@/src/console/metrics';
import { duration } from '@/app/_ui/time';
import styles from './MetricsBar.module.css';

const percent = (part: number, whole: number) => (whole ? `${Math.round((part / whole) * 100)}%` : '–');
const rupees = (n: number) => `₹${n.toFixed(2)}`;
const time = (seconds: number | null) => (seconds === null ? '–' : duration(seconds));

/** Each number shows its exact formula on hover, focus or tap. The SQL is in src/console/metrics.ts. */
export function MetricsBar({ metrics: m }: { metrics: Metrics | null }) {
  if (!m) return <section className={styles.metrics} aria-label="Metrics" aria-busy="true"><div className={`skeleton ${styles.loading}`} /><div className={`skeleton ${styles.loading}`} /></section>;
  const funnel: [label: string, chats: number, formula: string][] = [
    ['Contacted', m.contacted, 'Chats with at least one message from the agent.'],
    ['Replied', m.replied, 'Contacted chats with at least one customer message.'],
    ['Resolved', m.resolved, 'Contacted chats with at least one confirmed TMS write: re-attempt, address, prepaid or return.'],
    ['Rescued', m.rescued, 'Contacted chats with a confirmed re-attempt, address fix or prepaid switch, whose parcel is not marked as a return now. This is an early sign, not proof of delivery.'],
  ];
  const others: [label: string, value: string, formula: string, extra?: string][] = [
    ['Needs a person', `${m.needsHuman}`, 'Contacted chats that wait for a person right now.'],
    ['RTO confirmed', `${m.returned}`, 'Contacted chats whose shipment is a confirmed return now, whether we or somebody else confirmed it.'],
    ['Opted out', `${m.optedOut}`, 'Contacted chats whose customer said STOP.'],
    ['Time to resolve', time(m.secondsFromFirstMessage), 'Median of: first confirmed TMS write − our first message. Resolved chats only.', 'from first message'],
    ['Time to resolve', time(m.secondsFromFailedAttempt), 'Median of: first confirmed TMS write − failed delivery attempt. Resolved chats only.', 'from failed attempt'],
    ['Cost per rescue', m.rsPerRescue === null ? '–' : rupees(m.rsPerRescue),
      `(AI ${rupees(m.llmRs)} + messages ${rupees(m.messagingRs)}) ÷ rescued shipments. AI: real token counts × list price. Messages: contacted chats × an ASSUMED price per chat.`, 'messaging is assumed'],
  ];
  return (
    <section className={styles.metrics} aria-label="Metrics">
      <div className={styles.funnel}>
        <dl>
          {funnel.map(([label, chats, formula]) => (
            <div key={label} className={styles.step} tabIndex={0} aria-describedby={`formula-${label}`}>
              <dt>{label}</dt>
              <dd className={styles.track} aria-hidden="true"><span style={{ width: `${m.contacted ? (chats / m.contacted) * 100 : 0}%` }} /></dd>
              <dd className={styles.number}><strong>{chats}</strong> <span>{percent(chats, m.contacted)}</span></dd>
              <dd id={`formula-${label}`} role="tooltip" className={styles.formula}>{formula}</dd>
            </div>
          ))}
        </dl>
        <p className={styles.note}>Share of contacted chats. Rescued is a leading indicator: the sandbox never reports whether a parcel was delivered.</p>
      </div>
      <dl className={styles.others}>
        {others.map(([label, value, formula, extra], i) => (
          <div key={i} className={styles.metric} tabIndex={0} aria-describedby={`formula-${i}`}>
            <dt>{label}</dt>
            <dd><strong>{value}</strong>{extra && <small>{extra}</small>}</dd>
            <dd id={`formula-${i}`} role="tooltip" className={styles.formula}>{formula}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

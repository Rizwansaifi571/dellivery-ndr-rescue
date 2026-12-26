import type { Metrics } from '@/src/console/metrics';
import { duration } from '@/app/_ui/time';
import styles from './MetricsBar.module.css';

const percent = (part: number, whole: number) => (whole ? `${Math.round((part / whole) * 100)}%` : '–');
const rupees = (n: number) => `₹${n.toFixed(2)}`;

/** Each number shows its exact formula on hover, focus or tap. The SQL is in src/console/metrics.ts. */
export function MetricsBar({ metrics: m }: { metrics: Metrics | null }) {
  const time = (seconds: number | null | undefined) => (seconds === null || seconds === undefined ? '–' : duration(seconds));
  const items: [label: string, value: string, formula: string, extra?: string][] = !m ? [] : [
    ['Contacted', `${m.contacted}`, 'Chats with at least one message from the agent.'],
    ['Replied', `${m.replied}`, 'Contacted chats with at least one customer message.', percent(m.replied, m.contacted)],
    ['Resolved', `${m.resolved}`, 'Contacted chats with at least one confirmed TMS write: re-attempt, address, prepaid or return.', percent(m.resolved, m.contacted)],
    ['Rescued', percent(m.rescued, m.contacted), 'Rescued ÷ contacted. Rescued: a confirmed re-attempt, address fix or prepaid switch, and the parcel is not marked as a return now. This is an early sign, not proof of delivery.', `${m.rescued} chats`],
    ['RTO confirmed', `${m.returned}`, 'Contacted chats whose shipment is a confirmed return now, whether we or somebody else confirmed it.'],
    ['Opted out', `${m.optedOut}`, 'Contacted chats whose customer said STOP.'],
    ['Needs a person', `${m.needsHuman}`, 'Contacted chats that wait for a person right now.'],
    ['Time to resolve', time(m.secondsFromFirstMessage), 'Median of: first confirmed TMS write − our first message. Resolved chats only.', 'from first message'],
    ['Time to resolve', time(m.secondsFromFailedAttempt), 'Median of: first confirmed TMS write − failed delivery attempt. Resolved chats only.', 'from failed attempt'],
    ['Cost per rescue', m.rsPerRescue === null ? '–' : rupees(m.rsPerRescue),
      `(AI ${rupees(m.llmRs)} + messages ${rupees(m.messagingRs)}) ÷ rescued shipments. AI: real token counts × list price. Messages: contacted chats × an ASSUMED price per chat.`, 'messaging is assumed'],
  ];
  return (
    <section aria-label="Metrics">
      <dl className={styles.bar} aria-busy={!m}>
        {!m && Array.from({ length: 10 }, (_, i) => <div key={i} className={styles.loading} />)}
        {items.map(([label, value, formula, extra], i) => (
          <div key={i} className={styles.metric} tabIndex={0} aria-describedby={`formula-${i}`}>
            <dt>{label}</dt>
            <dd><strong>{value}</strong> {extra && <small>{extra}</small>}</dd>
            <dd id={`formula-${i}`} role="tooltip" className={styles.formula}>{formula}</dd>
          </div>
        ))}
      </dl>
      <p className={styles.note}>Rescued is a leading indicator: the sandbox never reports whether a parcel was delivered.</p>
    </section>
  );
}

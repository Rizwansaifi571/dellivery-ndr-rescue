import Link from 'next/link';
import type { ListRow, Overview } from '@/src/console/queries';
import { LANGUAGE_NAMES, REASONS, wordsFor } from '@/src/console/labels';
import { NeedsPerson, SourceTag, StatusBadge } from '@/app/_ui/Badges';
import { Icon } from '@/app/_ui/Icon';
import { since } from '@/app/_ui/time';
import styles from './ConversationList.module.css';

interface Props {
  data: Overview | null;
  page: number;
  filtered: boolean;
  change: (changes: Record<string, string>) => void;
}

export function ConversationList({ data, page, filtered, change }: Props) {
  if (!data) return <div className={styles.loading} role="status">Loading conversations…</div>;
  if (!data.rows.length) {
    return (
      <div className={styles.empty}>
        <h2>{filtered ? 'No conversation matches these filters' : 'No conversations yet'}</h2>
        {filtered ? <p>Change or clear the filters above.</p> : <p>Start one yourself: <Link href="/demo">try it as a customer</Link>. It appears here at once.</p>}
      </div>
    );
  }
  const pages = Math.ceil(data.total / data.pageSize);
  return (
    <>
      <table className={styles.table}>
        <thead>
          <tr><th>Shipment</th><th>Status</th><th>Reason</th><th>Language</th><th>Last message</th><th>Waiting</th><th>Source</th></tr>
        </thead>
        <tbody>{data.rows.map((row) => <Row key={row.id} row={row} />)}</tbody>
      </table>
      <nav className={styles.pages} aria-label="Pages">
        <span>{data.total} conversation{data.total === 1 ? '' : 's'}, page {page} of {pages}</span>
        <button type="button" className="button" disabled={page <= 1} onClick={() => change({ page: String(page - 1) })}><Icon name="back" /> Previous</button>
        <button type="button" className="button" disabled={page >= pages} onClick={() => change({ page: String(page + 1) })}>Next <Icon name="next" /></button>
      </nav>
    </>
  );
}

const SENDERS: Record<string, string> = { customer: 'Customer', agent: 'Agent', human: 'Desk' };

const Row = ({ row }: { row: ListRow }) => (
  <tr className={row.needsHuman ? styles.urgent : undefined}>
    <td className={styles.shipment}><Link prefetch={false} href={`/console/${row.id}`}>{row.awb}</Link><span>{row.brand}</span></td>
    <td className={styles.status}>{row.needsHuman && <NeedsPerson />}<StatusBadge status={row.status} outcome={row.outcome} /></td>
    <td className={styles.reason}>{REASONS[row.reason] ?? wordsFor(row.reason)}</td>
    <td>{LANGUAGE_NAMES[row.language] ?? row.language}</td>
    <td className={styles.last}>{row.lastMessage ? <p><b>{SENDERS[row.lastMessage.from]}:</b> {row.lastMessage.text}</p> : 'No message was sent'}</td>
    <td className={styles.waiting}>{waiting(row)}</td>
    <td><SourceTag source={row.source} /></td>
  </tr>
);

/** Who waits, and for how long: the customer for us, or we for the customer. */
function waiting(row: ListRow) {
  if (row.needsHumanSince) return <strong>{since(row.needsHumanSince)}</strong>;
  if (row.lastMessage && row.lastMessage.from !== 'customer' && (row.status === 'waiting' || row.status === 'talking')) return <span className={styles.muted}>on customer, {since(row.lastMessage.at)}</span>;
  return <span className={styles.muted}>–</span>;
}

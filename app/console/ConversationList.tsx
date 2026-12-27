import Link from 'next/link';
import type { ListRow, Overview } from '@/src/console/queries';
import { LanguageTag, StatusDot } from '@/app/_ui/Badges';
import { Icon } from '@/app/_ui/Icon';
import { Empty, Loading } from '@/app/_ui/States';
import { langOf } from '@/app/_ui/lang';
import { ago, since } from '@/app/_ui/time';
import styles from './ConversationList.module.css';

type Change = (changes: Record<string, string>) => void;
const TABS = [['all', 'All', {}], ['needs', 'Needs a person', { needs: '1' }], ['talking', 'Talking', { status: 'talking' }], ['resolved', 'Resolved', { status: 'resolved' }]] as const;

export function Tabs({ values, counts, change }: { values: Record<string, string>; counts: Overview['tabs']; change: Change }) {
  const now = values.needs ? 'needs' : values.status === 'talking' || values.status === 'resolved' ? values.status : 'all';
  return (
    <div className={styles.tabs} role="group" aria-label="Show">
      {TABS.map(([id, name, filter]) => (
        <button key={id} type="button" aria-pressed={id === now} onClick={() => change({ needs: '', status: '', ...filter })}>{name} <span>{counts?.[id] ?? ' '}</span></button>
      ))}
    </div>
  );
}

interface Props {
  data: Overview | null;
  /** The rows still belong to the filters from before. */
  stale: boolean;
  selected: string | null;
  values: Record<string, string>;
  open: (id: string) => void;
  href: (id: string) => string;
  change: Change;
  retry: () => void;
}

export function ConversationList({ data, stale, selected, values, open, href, change, retry }: Props) {
  if (!data) return <Loading label="Loading conversations…" retry={retry} className={styles.rows}>{Array.from({ length: 8 }, (_, i) => <div key={i} className={styles.bone}><i className="skeleton" /><i className="skeleton" /></div>)}</Loading>;
  if (!data.rows.length) return <div className={styles.rows}><Nothing values={values} change={change} /></div>;
  const page = Number(values.page ?? 1);
  const pages = Math.ceil(data.total / data.pageSize);
  return (
    <>
      <ul className={styles.rows} data-stale={stale} aria-busy={stale}>
        {data.rows.map((row) => (
          <li key={row.id}>
            <a
              href={href(row.id)} data-row={row.id} className={styles.row} aria-current={row.id === selected ? 'true' : undefined}
              onClick={(e) => { if (e.metaKey || e.ctrlKey || e.shiftKey) return; e.preventDefault(); open(row.id); }}
            >
              <span className={styles.awb}>{row.awb}</span>
              <Time row={row} waiting={Boolean(values.needs)} />
              <LastMessage row={row} />
              <LanguageTag language={row.language} />
              <StatusDot status={row.status} needsHuman={row.needsHuman} />
            </a>
          </li>
        ))}
      </ul>
      <nav className={styles.pages} aria-label="Pages">
        <span>{(page - 1) * data.pageSize + 1}–{(page - 1) * data.pageSize + data.rows.length} of {data.total}</span>
        <button type="button" className="button quiet" aria-label="Previous page" disabled={page <= 1} onClick={() => change({ page: String(page - 1) })}><Icon name="back" /></button>
        <button type="button" className="button quiet" aria-label="Next page" disabled={page >= pages} onClick={() => change({ page: String(page + 1) })}><Icon name="next" /></button>
      </nav>
    </>
  );
}

const SENDERS: Record<string, string> = { agent: 'Agent: ', human: 'Desk: ' };
const LastMessage = ({ row: { lastMessage: m } }: { row: ListRow }) => (
  <span className={styles.last}>{m ? <><b>{SENDERS[m.from]}</b><span lang={langOf(m.text)}>{m.text}</span></> : 'No message was sent'}</span>
);

/** When something last happened. In "Needs a person" it is how long the customer has waited. */
function Time({ row, waiting }: { row: ListRow; waiting: boolean }) {
  if (waiting && row.needsHumanSince) return <time dateTime={row.needsHumanSince}><b>waits {since(row.needsHumanSince)}</b></time>;
  return row.lastMessage ? <time dateTime={row.lastMessage.at}>{ago(row.lastMessage.at)}</time> : <span />;
}

function Nothing({ values, change }: { values: Record<string, string>; change: Change }) {
  const { page: _, needs, status, ...filters } = values;
  const clear = <button type="button" className="button" onClick={() => change(Object.fromEntries(Object.keys(values).map((name) => [name, ''])))}>Show all chats</button>;
  if (Object.keys(filters).length || values.page) return <Empty icon="search" title="No chat matches" action={clear}>Try another AWB, or remove a filter.</Empty>;
  if (needs) return <Empty icon="check" title="Nobody is waiting" action={clear}>A chat appears here when the agent needs a person.</Empty>;
  if (status) return <Empty icon="chat" title="No chat here" action={clear}>No chat has this status right now.</Empty>;
  return <Empty icon="inbox" title="No chats yet" action={<Link className="button" href="/demo">Try it as a customer</Link>}>Start one yourself. It appears here at once.</Empty>;
}

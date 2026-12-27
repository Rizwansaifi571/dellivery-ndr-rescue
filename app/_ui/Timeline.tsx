import type { TimelineEntry } from '@/src/console/timeline';
import styles from './Timeline.module.css';
import { clock, dayName } from './time';

/** Newest first, so the latest event is visible without scrolling. */
export function Timeline({ entries }: { entries: TimelineEntry[] }) {
  if (!entries.length) return <p className={styles.detail}>Nothing has happened yet.</p>;
  const newest = [...entries].reverse();
  return (
    <ol className={styles.list}>
      {newest.map((e, i) => (
        <li key={e.id}>
          {dayName(e.at) !== (i ? dayName(newest[i - 1]!.at) : '') && <h3 className={styles.day}>{dayName(e.at)}</h3>}
          <div className={`${styles.entry} ${e.from === 'tms' ? styles.tms : ''}`}>
            <time dateTime={e.at}>{clock(e.at)}</time>
            <span className={styles.stop} />
            <div className={styles.text}>{e.text}{e.detail && <p className={styles.detail}>{e.detail}</p>}</div>
            <span className={styles.from}>{e.from === 'tms' ? 'TMS' : 'Our app'}</span>
          </div>
        </li>
      ))}
    </ol>
  );
}

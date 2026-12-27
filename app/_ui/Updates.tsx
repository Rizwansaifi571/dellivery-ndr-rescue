import type { TimelineEntry } from '@/src/console/timeline';
import { Icon, type IconName } from './Icon';
import { Timeline } from './Timeline';
import styles from './Updates.module.css';
import { highlights } from './story';

const ICONS: [match: RegExp, icon: IconName][] = [
  [/^call/, 'phone'], [/^human|^needs/, 'person'], [/^reminder/, 'clock'], [/rejected|unknown|FAILED/, 'alert'], [/blocked|OPTED/, 'blocked'],
  [/^PAYMENT/, 'card'], [/^ADDRESS/, 'pin'], [/^RTO/, 'replaced'], [/^decision/, 'chat'], [/reading/, 'search'],
];
const iconOf = (type: string) => ICONS.find(([match]) => match.test(type))?.[1] ?? 'check';

/** The last few steps that matter. Everything else is one click away. */
export function Updates({ timeline }: { timeline: TimelineEntry[] }) {
  return (
    <section className={styles.updates}>
      <h2>What just happened</h2>
      <ol>
        {highlights(timeline, 3).map((e) => (
          <li key={e.id}>
            <Icon name={iconOf(e.type)} />
            <p>{e.text}{e.detail && <small>{e.detail}</small>}</p>
            <span>{e.from === 'tms' ? 'TMS' : 'Our app'}</span>
          </li>
        ))}
      </ol>
      <details>
        <summary><Icon name="next" size={16} /> All updates ({timeline.length})</summary>
        <Timeline entries={timeline} />
      </details>
    </section>
  );
}

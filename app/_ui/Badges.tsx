import type { Source } from '@/src/agent/service';
import { ACTIONS, SOURCE_NAMES, STATUSES, type Status } from '@/src/console/labels';
import styles from './Badges.module.css';
import { Icon, type IconName } from './Icon';

const ICONS: Record<Status, IconName> = { waiting: 'clock', talking: 'chat', with_person: 'person', resolved: 'check', opted_out: 'blocked', closed: 'replaced' };

/** An icon and words together, so the colour is never the only sign. */
export const StatusBadge = ({ status, outcome }: { status: Status; outcome?: string | null }) => (
  <span className={`${styles.badge} ${styles[status]}`}>
    <Icon name={ICONS[status]} size={15} /> {status === 'resolved' && outcome ? (ACTIONS[outcome] ?? STATUSES.resolved) : STATUSES[status]}
  </span>
);
export const NeedsPerson = () => <span className={`${styles.badge} ${styles.needs}`}><Icon name="alert" size={15} /> Needs a person</span>;
export const SourceTag = ({ source }: { source: Source }) => <span className={styles.source}>{SOURCE_NAMES[source]}</span>;

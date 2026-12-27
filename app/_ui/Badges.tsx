import type { Source } from '@/src/agent/service';
import { LANGUAGE_NAMES, SOURCE_NAMES, STATUSES, type Status } from '@/src/console/labels';
import styles from './Badges.module.css';

const SHORT: Partial<Record<Status, string>> = { closed: 'Replaced' };

/** A dot and always a word, so the colour is never the only sign. */
export const StatusDot = ({ status, needsHuman }: { status: Status; needsHuman?: boolean }) => (
  <span className={styles.status}><i className={styles.dot} data-status={needsHuman ? 'needs' : status} />{needsHuman ? 'Needs a person' : (SHORT[status] ?? STATUSES[status])}</span>
);
export const SourceTag = ({ source }: { source: Source }) => <span className={styles.tag}>{SOURCE_NAMES[source]}</span>;
export const LanguageTag = ({ language }: { language: string }) => <span className={styles.tag}>{LANGUAGE_NAMES[language] ?? language}</span>;

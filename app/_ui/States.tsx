'use client';
import { type ReactNode, useEffect, useState } from 'react';
import { Icon, type IconName } from './Icon';
import styles from './States.module.css';

/**
 * Nothing for one second, then the skeleton, after ten seconds a way out. The children are the skeleton. They take their
 * space from the start, so nothing jumps.
 */
export function Loading({ label, retry, className = '', children }: { label: string; retry?: () => void; className?: string; children: ReactNode }) {
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    if (slow) return;
    const timer = setTimeout(() => setSlow(true), 10_000);
    return () => clearTimeout(timer);
  }, [slow]);
  return (
    <div className={styles.loading}>
      <span className="visually-hidden" role="status">{label}</span>
      <div className={`${styles.skeletons} ${className}`} data-delayed aria-hidden="true">{children}</div>
      {slow && (
        <div className={styles.slow} role="alert">
          <p>This takes longer than usual.</p>
          <button type="button" className="button" onClick={() => { setSlow(false); retry ? retry() : location.reload(); }}><Icon name="refresh" /> Try again</button>
        </div>
      )}
    </div>
  );
}

/** Nothing to show: why, and one thing to do. */
export const Empty = ({ icon, title, children, action }: { icon: IconName; title: string; children: ReactNode; action?: ReactNode }) => (
  <div className={styles.empty}><Icon name={icon} size={28} /><h2>{title}</h2><p>{children}</p>{action}</div>
);

/** An error, shown inside the panel that failed. */
export const Problem = ({ text, retry }: { text: string; retry?: () => void }) => (
  <div className={styles.empty} role="alert">
    <Icon name="alert" size={28} /><p>{text}</p>
    {retry && <button type="button" className="button" onClick={retry}><Icon name="refresh" /> Try again</button>}
  </div>
);

import type { ReactNode } from 'react';
import { Rail } from '../Rail';
import { currentSession } from '../auth';
import styles from '../Rail.module.css';

/** The frame of all desk pages. Each page still checks the session itself. */
export default async function DeskLayout({ children }: { children: ReactNode }) {
  const session = await currentSession();
  if (!session) return children;
  return <div className={styles.frame}><Rail session={session} />{children}</div>;
}

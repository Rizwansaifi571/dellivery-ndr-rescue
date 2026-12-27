import { type ReactNode, Suspense } from 'react';
import { Inbox } from '../../Inbox';
import { currentSession } from '../../auth';

/** List and chat live here, above the pages, so opening another chat keeps the list as it is. */
export default async function InboxLayout({ children }: { children: ReactNode }) {
  if (!(await currentSession())) return children;
  return <><Suspense><Inbox /></Suspense>{children}</>;
}

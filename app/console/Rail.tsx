'use client';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import type { Session } from '@/src/console/session';
import { Icon } from '@/app/_ui/Icon';
import { request } from '@/app/_ui/request';
import styles from './Rail.module.css';

/** The slim bar of the desk: at the side, or on top on a small screen. */
export function Rail({ session }: { session: Session }) {
  const router = useRouter();
  const pathname = usePathname();
  const brands = pathname === '/console/brands';
  const logout = async () => {
    await request('/api/console/logout', {}).catch(() => {});
    router.replace('/console/login');
    router.refresh();
  };
  return (
    <header className={`on-ink ${styles.rail}`} data-chat={!brands && pathname !== '/console'}>
      <Link href="/" className={styles.mark} aria-label="NDR Rescue, start page"><Icon name="parcel" size={20} /></Link>
      <nav aria-label="Console">
        <Link href="/console" data-name="Inbox" aria-label="Inbox" aria-current={brands ? undefined : 'page'}><Icon name="inbox" size={22} /></Link>
        <Link href="/console?metrics=1" data-name="Metrics" aria-label="Metrics"><Icon name="chart" size={22} /></Link>
        <Link href="/console/brands" data-name="Brand settings" aria-label="Brand settings" aria-current={brands ? 'page' : undefined}><Icon name="sliders" size={22} /></Link>
      </nav>
      <button type="button" className={styles.me} popoverTarget="account" data-name={session.name} aria-label={`Account: ${session.name}`}><Icon name="person" size={22} /></button>
      <div id="account" popover="auto" className={styles.account}>
        <p><strong>{session.name}</strong><small>{session.demo ? 'You see everything. You can change demo and simulated chats only.' : 'Your name stands in the timeline of what you decide.'}</small></p>
        <button type="button" className="button" onClick={logout}>Log out</button>
      </div>
    </header>
  );
}

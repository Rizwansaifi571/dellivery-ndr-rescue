'use client';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import type { Session } from '@/src/console/session';
import { Icon } from '@/app/_ui/Icon';
import { errorText, request } from '@/app/_ui/request';
import styles from './Header.module.css';

export function Header({ session }: { session: Session }) {
  const router = useRouter();
  const [note, setNote] = useState<string | null>(null);
  const sync = async () => {
    setNote('Starting the sync…');
    try {
      await request('/api/console/sync', {});
      setNote('Sync started. New failed deliveries are read in the background, which takes up to 3 minutes.');
    } catch (error) {
      setNote(errorText(error));
    }
  };
  const logout = async () => {
    await request('/api/console/logout', {}).catch(() => {});
    router.replace('/console/login');
    router.refresh();
  };
  return (
    <header className={styles.header}>
      <Link href="/console" className={styles.name}><Icon name="parcel" size={22} /> NDR desk</Link>
      <p className={styles.note} role="status">{note}</p>
      <Link href="/console/brands">Brands</Link>
      <button type="button" className="button" onClick={sync}><Icon name="refresh" /> Sync now</button>
      <span className={styles.who} title={session.demo ? 'You can change demo and simulated chats only' : undefined}><Icon name="person" /> {session.name}</span>
      <button type="button" className="button" onClick={logout}>Log out</button>
    </header>
  );
}

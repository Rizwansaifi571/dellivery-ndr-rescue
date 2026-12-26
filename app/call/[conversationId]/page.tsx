import type { Metadata } from 'next';
import { Call } from '@/app/_ui/Call';
import styles from './page.module.css';

// Like the chat: the link itself is the key, so it must not end up in search engines or in other sites' logs.
export const metadata: Metadata = { title: 'Browser call', robots: { index: false }, referrer: 'no-referrer' };

export default async function CallPage({ params }: { params: Promise<{ conversationId: string }> }) {
  return <main className={styles.page}><Call id={(await params).conversationId} /></main>;
}

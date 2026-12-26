import type { Metadata } from 'next';
import { Chat } from '@/app/_ui/Chat';
import styles from './page.module.css';

// The link itself is the key to the chat, so it must not end up in search engines or in other sites' logs.
export const metadata: Metadata = { title: 'Your delivery', robots: { index: false }, referrer: 'no-referrer' };

export default async function ChatPage({ params }: { params: Promise<{ conversationId: string }> }) {
  return <main className={styles.page}><Chat id={(await params).conversationId} /></main>;
}

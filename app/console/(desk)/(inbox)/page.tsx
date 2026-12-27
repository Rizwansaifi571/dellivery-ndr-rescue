import type { Metadata } from 'next';
import { requireSession } from '../../auth';

export const metadata: Metadata = { title: 'Inbox', robots: { index: false } };

/** The layout draws the inbox. */
export default async function ConsolePage() {
  await requireSession();
  return null;
}

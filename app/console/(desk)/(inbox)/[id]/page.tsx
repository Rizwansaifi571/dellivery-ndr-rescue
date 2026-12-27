import type { Metadata } from 'next';
import { requireSession } from '../../../auth';

export const metadata: Metadata = { title: 'Conversation', robots: { index: false } };

/** A direct link to one chat. The layout reads the address and opens it beside the list. */
export default async function ConversationPage({ params }: { params: Promise<{ id: string }> }) {
  await requireSession(`/console/${(await params).id}`);
  return null;
}

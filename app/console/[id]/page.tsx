import type { Metadata } from 'next';
import { Header } from '../Header';
import { requireSession } from '../auth';
import { Conversation } from './Conversation';

export const metadata: Metadata = { title: 'Conversation', robots: { index: false } };

export default async function ConversationPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const session = await requireSession(`/console/${id}`);
  return (
    <>
      <Header session={session} />
      <Conversation id={id} />
    </>
  );
}

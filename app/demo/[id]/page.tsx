import type { Metadata } from 'next';
import { DemoScreen } from './DemoScreen';

export const metadata: Metadata = { title: 'Demo chat', robots: { index: false }, referrer: 'no-referrer' };

export default async function DemoChatPage({ params }: { params: Promise<{ id: string }> }) {
  return <DemoScreen id={(await params).id} />;
}

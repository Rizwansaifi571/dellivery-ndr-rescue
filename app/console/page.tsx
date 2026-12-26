import type { Metadata } from 'next';
import { Suspense } from 'react';
import { Header } from './Header';
import { Overview } from './Overview';
import { requireSession } from './auth';

export const metadata: Metadata = { title: 'Ops console', robots: { index: false } };

export default async function ConsolePage() {
  const session = await requireSession();
  return (
    <>
      <Header session={session} />
      <Suspense><Overview /></Suspense>
    </>
  );
}

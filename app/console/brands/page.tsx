import type { Metadata } from 'next';
import { Header } from '../Header';
import { requireSession } from '../auth';
import { Brands } from './Brands';

export const metadata: Metadata = { title: 'Brand settings', robots: { index: false } };

export default async function BrandsPage() {
  const session = await requireSession('/console/brands');
  return (
    <>
      <Header session={session} />
      <Brands />
    </>
  );
}

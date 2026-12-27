import type { Metadata } from 'next';
import { requireSession } from '../../auth';
import { Brands } from './Brands';

export const metadata: Metadata = { title: 'Brand settings', robots: { index: false } };

export default async function BrandsPage() {
  await requireSession('/console/brands');
  return <Brands />;
}

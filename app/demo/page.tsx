import type { Metadata } from 'next';
import Link from 'next/link';
import { Icon } from '../_ui/Icon';
import { StartDemo } from './StartDemo';
import styles from './page.module.css';

export const metadata: Metadata = { title: 'Try it as a customer' };

export default function DemoPage() {
  return (
    <main className={styles.page}>
      <Link href="/" className={styles.back}><Icon name="back" /> Start page</Link>
      <h1>Try it as a customer</h1>
      <p className={styles.lead}>Your parcel could not be delivered. Choose why, and in which language we should write to you. We create a fresh test shipment, and you answer the agent.</p>
      <StartDemo />
    </main>
  );
}

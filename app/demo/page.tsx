import type { Metadata } from 'next';
import Link from 'next/link';
import { Brand } from '../_ui/Brand';
import { Icon } from '../_ui/Icon';
import { StartDemo } from './StartDemo';
import styles from './page.module.css';

export const metadata: Metadata = { title: 'Try it as a customer' };

export default function DemoPage() {
  return (
    <main className={styles.page}>
      <div className={`on-ink ${styles.intro}`}>
        <Brand />
        <div>
          <h1>Try it as a customer</h1>
          <p className={styles.lead}>Your parcel could not be delivered. We create a fresh test shipment, and you answer the agent.</p>
        </div>
        <p className={styles.note}><Icon name="info" /> Sandbox data. No real customer is contacted.</p>
        <Link href="/" className="back"><Icon name="back" /> Start page</Link>
      </div>
      <StartDemo />
    </main>
  );
}

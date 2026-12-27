import type { Metadata } from 'next';
import Link from 'next/link';
import { Brand } from '../_ui/Brand';
import { Icon } from '../_ui/Icon';
import { Journey } from './Journey';
import styles from './page.module.css';

export const metadata: Metadata = { title: 'How it works' };

export default function HowItWorksPage() {
  return (
    <main className={styles.page}>
      <header className={`on-ink ${styles.top}`}>
        <Brand name="Dellivery NDR Rescue" />
        <Link href="/demo">Try it as a customer</Link>
      </header>
      <Journey>
        <div className={styles.head}>
          <h1>From failed delivery to one booking</h1>
          <p><Icon name="info" /> Illustration with an invented parcel. Nothing is sent from this page.</p>
        </div>
      </Journey>
    </main>
  );
}

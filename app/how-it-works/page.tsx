import type { Metadata } from 'next';
import { Icon } from '../_ui/Icon';
import { SiteHeader } from '../_ui/SiteHeader';
import { Journey } from './Journey';
import styles from './page.module.css';

export const metadata: Metadata = { title: 'How it works' };

export default function HowItWorksPage() {
  return (
    <main className={styles.page}>
      <SiteHeader current="/how-it-works" />
      <Journey>
        <div className={styles.head}>
          <h1>From failed delivery to one booking</h1>
          <p><Icon name="info" /> Illustration with an invented parcel. Nothing is sent from this page.</p>
        </div>
      </Journey>
    </main>
  );
}

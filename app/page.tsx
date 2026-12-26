import Link from 'next/link';
import { Icon } from './_ui/Icon';
import styles from './page.module.css';

export default function Home() {
  return (
    <main className={styles.page}>
      <div className={styles.intro}>
        <p className={styles.name}><Icon name="parcel" size={22} /> Dellivery NDR Rescue</p>
        <h1>Failed delivery? Fixed in one chat.</h1>
        <p className={styles.lead}>
          When a cash-on-delivery parcel cannot be delivered, this agent messages the customer in English, Hinglish, Hindi or Tamil. It books a new
          slot, corrects the address, switches to prepaid or confirms the return, and writes the result to the delivery system exactly once.
        </p>
        <div className={styles.actions}>
          <Link className="button primary" href="/demo"><Icon name="chat" /> Try it as a customer</Link>
          <Link className="button" href="/console"><Icon name="person" /> Open the ops console</Link>
        </div>
        <p className={styles.note}><Icon name="info" /> All data here is sandbox data. No real customer is contacted.</p>
      </div>

      <figure className={styles.example} aria-label="Example conversation">
        <p className={styles.agent}>To check: delivery tomorrow, Tuesday 29 Dec, morning. Shall I book it? Please reply YES.</p>
        <p className={styles.customer} lang="hi-Latn">haan but shaam ko</p>
        <p className={styles.agent} lang="hi-Latn">Ek baar check kar lijiye: delivery kal, Mangalvaar 29 Dec, shaam. Book kar doon? Haan likhiye.</p>
        <p className={styles.customer} lang="hi-Latn">haan</p>
        <figcaption><Icon name="check" /> Delivery system: re-attempt booked once, Tue 29 Dec, evening</figcaption>
      </figure>
    </main>
  );
}

import Link from 'next/link';
import { Brand } from './_ui/Brand';
import { Icon } from './_ui/Icon';
import styles from './page.module.css';

/** The same question in the agent's own words. The sentences are the real templates from src/agent/templates/. */
const QUESTION = [
  ['English', 'en', 'To check: delivery tomorrow, Tuesday 29 Dec, evening. Shall I book it? Please reply YES.', 'yes'],
  ['Hinglish', 'hi-Latn', 'Ek baar check kar lijiye: delivery kal, Mangalvaar 29 Dec, shaam. Book kar doon? Haan likhiye.', 'haan'],
  ['Hindi', 'hi', 'एक बार देख लीजिए: डिलीवरी कल, मंगलवार 29 दिसंबर, शाम। बुक कर दूँ? कृपया हाँ लिखिए।', 'हाँ'],
  ['Tamil', 'ta', 'சரிபார்க்கவும்: டெலிவரி நாளை, செவ்வாய் 29 டிசம்பர், மாலை. பதிவு செய்யலாமா? ஆம் என்று பதில் அனுப்பவும்.', 'ஆம்'],
] as const;

export default function Home() {
  return (
    <main>
      <div className={`on-ink ${styles.hero}`}>
        <header className={styles.top}>
          <Brand name="Dellivery NDR Rescue" />
          <Link href="/how-it-works">How it works</Link>
        </header>
        <div className={styles.intro}>
          <h1>A failed delivery, fixed in one chat.</h1>
          <p className={styles.lead}>The agent writes to the customer, waits for a clear yes, and books the new delivery exactly once.</p>
          <div className={styles.actions}>
            <Link className="button primary" href="/demo"><Icon name="chat" /> Try it as a customer</Link>
            <Link className="button" href="/console"><Icon name="person" /> Open the ops console</Link>
          </div>
          <p className={styles.note}><Icon name="info" /> All data here is sandbox data. No real customer is contacted.</p>
        </div>

        <figure className={styles.scene} aria-label="Example: a chat becomes a booking">
          <div className={styles.chat}>
            <p className={styles.agent}>To check: delivery tomorrow, Tuesday 29 Dec, morning. Shall I book it? Please reply YES.</p>
            <p className={styles.customer} lang="hi-Latn">haan but shaam ko</p>
            <p className={styles.agent} lang="hi-Latn">Ek baar check kar lijiye: delivery kal, Mangalvaar 29 Dec, shaam. Book kar doon? Haan likhiye.</p>
            <p className={styles.customer} lang="hi-Latn">haan</p>
          </div>
          <span className={styles.line} aria-hidden="true"><i /></span>
          <figcaption className={styles.slip}>
            <span className={styles.stamp}><Icon name="check" size={26} /></span>
            <span className={styles.states}>
              <span className={styles.before} aria-hidden="true"><b>Failed delivery</b><small>Waiting for the customer</small></span>
              <span className={styles.after}><b>Re-attempt scheduled</b><small>Tue 29 Dec, evening. Booked once.</small></span>
            </span>
            <span className={styles.system}>Example of a booking in the delivery system (TMS)</span>
          </figcaption>
        </figure>
      </div>

      <section className={styles.languages} aria-labelledby="languages">
        <h2 id="languages">One question before every booking, in the customer’s language</h2>
        <dl>
          {QUESTION.map(([name, lang, question, yes]) => (
            <div key={lang}>
              <dt>{name}</dt>
              <dd lang={lang}>{question}</dd>
              <dd lang={lang} className={styles.yes}>{yes}</dd>
            </div>
          ))}
        </dl>
        <Link className="button" href="/how-it-works">See what happens after the yes <Icon name="next" /></Link>
      </section>
    </main>
  );
}

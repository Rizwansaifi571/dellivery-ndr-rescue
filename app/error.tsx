'use client';
import Link from 'next/link';
import styles from './message.module.css';

/** Shown if a page crashes. The details stay in the browser console and the server log. */
export default function ErrorPage({ reset }: { reset: () => void }) {
  return (
    <main className={`on-ink ${styles.page}`}>
      <h1>This page has a problem</h1>
      <p>Nothing you sent is lost. Please load it again.</p>
      <button type="button" className="button primary" onClick={reset}>Load again</button>
      <Link href="/">Start page</Link>
    </main>
  );
}

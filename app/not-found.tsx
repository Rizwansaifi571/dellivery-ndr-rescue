import Link from 'next/link';
import { SiteHeader } from './_ui/SiteHeader';
import styles from './message.module.css';

export default function NotFound() {
  return (
    <>
      <SiteHeader />
      <main className={`on-ink ${styles.page}`}>
        <h1>There is no page here</h1>
        <Link href="/">Start page</Link>
      </main>
    </>
  );
}

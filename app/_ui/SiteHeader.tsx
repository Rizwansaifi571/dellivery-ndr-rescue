import Link from 'next/link';
import { Brand } from './Brand';
import styles from './SiteHeader.module.css';

const PAGES = [['/demo', 'Try it as a customer'], ['/how-it-works', 'How it works'], ['/console', 'Ops console']] as const;

/** The same bar on every public page. */
export const SiteHeader = ({ current }: { current?: string }) => (
  <header className={`on-ink ${styles.header}`}>
    <Brand />
    <nav aria-label="Pages">
      {PAGES.map(([href, name]) => <Link key={href} href={href} prefetch={href !== '/console'} aria-current={href === current ? 'page' : undefined}>{name}</Link>)}
    </nav>
  </header>
);

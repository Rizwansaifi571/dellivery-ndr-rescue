import type { Metadata } from 'next';
import { getContext } from '@/src/runtime';
import { SiteHeader } from '@/app/_ui/SiteHeader';
import { LoginForm } from './LoginForm';
import styles from './login.module.css';

export const metadata: Metadata = { title: 'Log in', robots: { index: false } };

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ next?: string }> }) {
  const { config } = await getContext();
  const { next = '' } = await searchParams;
  // Only our own console pages, so that a link cannot send somebody to another site after the login.
  const target = /^\/console(\/[0-9a-f-]{36})?$/.test(next) ? next : '/console';
  return (
    <main className={styles.page}>
      <SiteHeader current="/console" />
      <div className={`on-ink ${styles.intro}`}>
        <div>
          <h1>NDR ops console</h1>
          <p>Every chat, every TMS booking, and the ones that need a person.</p>
        </div>
      </div>
      <div className={styles.ways}>
        <LoginForm target={target} demoAccess={config.console.demoAccess} hasPassword={Boolean(config.console.password)} />
      </div>
    </main>
  );
}

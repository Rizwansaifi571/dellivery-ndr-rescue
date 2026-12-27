'use client';
import { useRouter } from 'next/navigation';
import { type FormEvent, useState } from 'react';
import { errorText, request } from '@/app/_ui/request';
import styles from './login.module.css';

export function LoginForm({ target, demoAccess, hasPassword }: { target: string; demoAccess: boolean; hasPassword: boolean }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  const login = async (body: unknown) => {
    setBusy(true);
    setProblem(null);
    try {
      await request('/api/console/login', body);
      router.replace(target);
      router.refresh();
    } catch (error) {
      setProblem(errorText(error));
      setBusy(false);
    }
  };
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    void login({ name: form.get('name'), password: form.get('password') });
  };

  return (
    <>
      {demoAccess && (
        <section className={styles.demo}>
          <h2>Just looking?</h2>
          <p>Demo access needs no password. You see everything and can work on demo and simulated chats.</p>
          <button type="button" className="button primary" disabled={busy} onClick={() => login({ demo: true })}>Enter demo</button>
        </section>
      )}
      {problem && <p className="notice bad" role="alert">{problem}</p>}
      {hasPassword && (
        <form className={styles.form} onSubmit={submit}>
          <h2>Desk login</h2>
          <label className="field">Your name<input name="name" required minLength={2} maxLength={40} autoComplete="name" /></label>
          <p className={styles.hint}>Shown in the timeline when you decide something.</p>
          <label className="field">Password<input name="password" type="password" required autoComplete="current-password" /></label>
          <button className={`button ${demoAccess ? '' : 'primary'}`} disabled={busy}>Log in</button>
        </form>
      )}
      {!demoAccess && !hasPassword && <p className="notice warn">The console is not set up yet. Set CONSOLE_PASSWORD on the server.</p>}
    </>
  );
}

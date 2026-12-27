import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { COOKIE, type Session, readSession } from '@/src/console/session';
import { getContext } from '@/src/runtime';

/** For the frame around the pages. It draws nothing without a session and leaves the redirect to the page, which knows its address. */
export async function currentSession(): Promise<Session | null> {
  const ctx = await getContext();
  return readSession(ctx.config, (await cookies()).get(COOKIE)?.value, ctx.now());
}

/** Every console page starts with this. The API routes check the same cookie again on their own. */
export async function requireSession(next = '/console'): Promise<Session> {
  return (await currentSession()) ?? redirect(`/console/login?next=${encodeURIComponent(next)}`);
}

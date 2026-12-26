import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { COOKIE, type Session, readSession } from '@/src/console/session';
import { getContext } from '@/src/runtime';

/** Every console page starts with this. The API routes check the same cookie again on their own. */
export async function requireSession(next = '/console'): Promise<Session> {
  const ctx = await getContext();
  const session = readSession(ctx.config, (await cookies()).get(COOKIE)?.value, ctx.now());
  return session ?? redirect(`/console/login?next=${encodeURIComponent(next)}`);
}

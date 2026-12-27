import { after } from 'next/server';
import { withSession } from '@/src/console/api';
import { runTick, startTick } from '@/src/jobs/tick';
import { allow } from '@/src/limits';
import { errorFields } from '@/src/logger';
import { problem } from '@/src/http';
import { getContext } from '@/src/runtime';

export const maxDuration = 300;

/** "Sync now": the same job and the same lease as the scheduler, so two can never run at once. */
export async function POST(request: Request) {
  const ctx = await getContext();
  return withSession(ctx, request, 'console sync', async (session) => {
    // Demo visitors have a limit of their own, so they cannot use up the one of the desk.
    if (!(await allow(ctx.db, session.demo ? 'sync-demo' : 'sync', 6, 3600))) return problem(429, 'too_many_syncs');
    const owner = await startTick(ctx);
    if (!owner) return problem(409, 'sync_is_running');
    after(() => runTick(ctx, owner).catch((error) => ctx.log.error('tick failed', errorFields(error))));
    return Response.json({ ok: true });
  });
}

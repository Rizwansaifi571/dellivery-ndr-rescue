import { after } from 'next/server';
import { runTick, startTick } from '@/src/jobs/tick';
import { errorFields } from '@/src/logger';
import { getContext } from '@/src/runtime';
import { secretMatches } from '@/src/security/crypto';

export const maxDuration = 300; // the Vercel Hobby limit; the tick stops itself at about 200 seconds

async function handle(request: Request) {
  const ctx = await getContext();
  const given = request.headers.get('authorization')?.replace(/^Bearer /, '');
  if (!secretMatches(given, ctx.config.cronSecret)) return Response.json({ error: 'unauthorized' }, { status: 401 });

  const owner = await startTick(ctx);
  if (!owner) return Response.json({ started: false, reason: 'already running' }, { status: 202 });
  // Answer now and keep working: free schedulers give up on slow responses.
  after(() => runTick(ctx, owner).catch((error) => ctx.log.error('tick failed', errorFields(error))));
  return Response.json({ started: true }, { status: 202 });
}

export const POST = handle; // the external scheduler
export const GET = handle; // Vercel cron always sends GET, with CRON_SECRET as the bearer token

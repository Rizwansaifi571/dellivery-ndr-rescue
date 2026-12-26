import type { Context } from '../context';
import { acquireLease, releaseLease } from '../db/lease';
import { forgetOldCounts } from '../limits';
import { errorFields } from '../logger';
import { continueSweep } from '../ndr/import';
import { getTenant, polledTenants } from '../tenants';
import { settleAll } from '../writeback/service';
import { runOutreach } from './outreach';
import { runDueReminders } from './reminders';

const LEASE = 'job:tick';

/** Returns null if a tick is already running. */
export const startTick = (ctx: Context) => acquireLease(ctx.db, LEASE, ctx.config.tick.leaseMs);

/** The background work, most urgent first. It stops before the function limit; the next tick continues. */
export async function runTick(ctx: Context, owner: string): Promise<void> {
  const stopAt = Date.now() + ctx.config.tick.budgetMs;
  try {
    // One failing step must not stop the others.
    const settled = await step(ctx, 'settle', () => settleAll(ctx, (id) => getTenant(ctx, id), stopAt));
    const reminders = await step(ctx, 'reminders', () => runDueReminders(ctx, stopAt));
    const sweepFinished = await step(ctx, 'sweep', async () => {
      let finished = true;
      for (const tenant of await polledTenants(ctx)) finished = (await continueSweep(ctx, tenant, stopAt)) && finished;
      return finished;
    });
    const started = await step(ctx, 'outreach', () => runOutreach(ctx, stopAt));
    await step(ctx, 'cleanup', () => forgetOldCounts(ctx.db));
    ctx.log.info('tick done', { settled, reminders, sweepFinished, started });
  } finally {
    await releaseLease(ctx.db, LEASE, owner);
  }
}

async function step<T>(ctx: Context, reason: string, work: () => Promise<T>): Promise<T | null> {
  try {
    return await work();
  } catch (error) {
    ctx.log.error('tick step failed', { reason, ...errorFields(error) });
    return null;
  }
}

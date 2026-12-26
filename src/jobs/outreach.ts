import { startConversation, withLease } from '../agent/service';
import type { Context } from '../context';
import { errorFields } from '../logger';
import { lookupNdr } from '../ndr/import';
import { istNow } from '../rules/dates';
import { hashPhone } from '../security/crypto';
import { polledTenants } from '../tenants';
import type { TmsTenant } from '../tms/client';
import type { Ndr } from '../tms/types';

/** Opens conversations for new NDRs of our own tenant. Never for eval tenants, and never at night. */
export async function runOutreach(ctx: Context, stopAt: number): Promise<number> {
  const { time } = istNow(ctx.now());
  if (time < '08:00' || time >= '21:00' || (await isTotalReached(ctx))) return 0;

  let started = 0;
  for (const tenant of await polledTenants(ctx)) {
    const optedOut = new Set((await ctx.db.query('select phone_hash from opt_outs where tenant_id = $1', [tenant.id])).map((o) => o.phone_hash));
    const open = await ctx.db.query(
      `select n.awb, n.customer ->> 'phone' as phone from ndrs n
       where n.tenant_id = $1 and n.status = 'open'
         and not exists (select 1 from conversations c where c.tenant_id = n.tenant_id and c.awb = n.awb)
         and not exists (select 1 from opt_outs o where o.tenant_id = n.tenant_id and o.awb = n.awb)
       order by n.attempted_at desc limit 500`,
      [tenant.id],
    );
    for (const { awb, phone } of open) {
      if (started >= ctx.config.outreachPerTick || Date.now() >= stopAt) return started;
      const hash = hashPhone(phone, ctx.config.encryptionKey);
      if (hash && optedOut.has(hash)) continue;
      try {
        // Our copy may be old. Ask the TMS, so that nobody is contacted about a parcel that is already sorted out.
        const ndr = await lookupNdr(ctx, tenant, awb, { priority: 'polling', deadline: stopAt });
        if (ndr?.status !== 'open') continue;
        if (!(await startIfBelowTotal(ctx, tenant, ndr))) return started;
        started++;
      } catch (error) {
        ctx.log.warn('outreach paused', { tenantId: tenant.id, awb, ...errorFields(error) });
        return started;
      }
    }
  }
  return started;
}

async function isTotalReached(ctx: Context): Promise<boolean> {
  const [row] = await ctx.db.query(`select count(*)::int as chats from conversations where source = 'pilot'`);
  return row!.chats >= ctx.config.outreachTotal;
}

/** Counting and starting happen under one lease, so two ticks at the same moment cannot both take the last place. */
const startIfBelowTotal = (ctx: Context, tenant: TmsTenant, ndr: Ndr): Promise<boolean> =>
  withLease(ctx, 'outreach:total', Date.now() + 20_000, async () => {
    if (await isTotalReached(ctx)) return false;
    await startConversation(ctx, tenant, ndr, { source: 'pilot' });
    return true;
  });

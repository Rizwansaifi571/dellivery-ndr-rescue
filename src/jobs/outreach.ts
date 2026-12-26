import { startConversation } from '../agent/service';
import type { Context } from '../context';
import { errorFields } from '../logger';
import { lookupNdr } from '../ndr/import';
import { istNow } from '../rules/dates';
import { hashPhone } from '../security/crypto';
import { polledTenants } from '../tenants';

/** Opens conversations for new NDRs of our own tenant. Never for eval tenants, and never at night. */
export async function runOutreach(ctx: Context, stopAt: number): Promise<number> {
  const { time } = istNow(ctx.now());
  if (time < '08:00' || time >= '21:00') return 0;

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
        await startConversation(ctx, tenant, ndr, { source: 'pilot' });
        started++;
      } catch (error) {
        ctx.log.warn('outreach paused', { tenantId: tenant.id, awb, ...errorFields(error) });
        return started;
      }
    }
  }
  return started;
}

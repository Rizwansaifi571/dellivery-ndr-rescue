import type { Context } from './context';
import type { Queryable } from './db/db';
import { hashPhone } from './security/crypto';

/** True when the customer said STOP for this shipment. Check it before every message and every write. */
export async function isOptedOut(db: Queryable, tenantId: number, awb: string): Promise<boolean> {
  return (await db.query('select 1 from opt_outs where tenant_id = $1 and awb = $2', [tenantId, awb])).length > 0;
}

export async function recordOptOut(ctx: Context, tenantId: number, awb: string): Promise<void> {
  const [ndr] = await ctx.db.query(`select customer ->> 'phone' as phone from ndrs where tenant_id = $1 and awb = $2 order by attempted_at desc limit 1`, [tenantId, awb]);
  await ctx.db.query('insert into opt_outs (tenant_id, awb, phone_hash) values ($1, $2, $3) on conflict do nothing', [
    tenantId, awb, hashPhone(ndr?.phone, ctx.config.encryptionKey),
  ]);
}

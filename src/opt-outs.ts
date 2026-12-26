import type { Queryable } from './db/db';

/** True when the customer said STOP for this shipment. Check it before every message and every write. */
export async function isOptedOut(db: Queryable, tenantId: number, awb: string): Promise<boolean> {
  return (await db.query('select 1 from opt_outs where tenant_id = $1 and awb = $2', [tenantId, awb])).length > 0;
}

export async function recordOptOut(db: Queryable, tenantId: number, awb: string): Promise<void> {
  await db.query('insert into opt_outs (tenant_id, awb) values ($1, $2) on conflict do nothing', [tenantId, awb]);
}

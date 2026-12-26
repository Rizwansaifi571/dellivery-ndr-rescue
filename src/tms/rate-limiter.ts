import type { Context } from '../context';
import type { Priority } from './types';

/**
 * Sliding window shared by all function instances through Postgres.
 * Returns 0 when the request may go now (and is counted), or how many milliseconds to wait.
 */
export async function reserveRequest(ctx: Context, tenantId: number, priority: Priority): Promise<number> {
  const { windowMs, max, maxPolling } = ctx.config.rateLimit;
  const limit = priority === 'live' ? max : maxPolling;

  return ctx.db.tx(async (q) => {
    // Locking the tenant row makes instances count one after the other, so two can never take the last place together.
    await q.query('select id from tenants where id = $1 for update', [tenantId]);
    // clock_timestamp(), not now(): now() is when the transaction began, which may be before we got the lock.
    await q.query(
      `delete from tms_requests where tenant_id = $1 and sent_at <= clock_timestamp() - $2 * interval '1 millisecond'`,
      [tenantId, windowMs],
    );
    const [state] = await q.query(
      `select
         (select ceil(extract(epoch from blocked_until - clock_timestamp()) * 1000)::int from tenants where id = $1) as blocked_ms,
         count(*)::int as used,
         -- the request that has to leave the window before we fit in
         ceil(extract(epoch from (array_agg(sent_at order by sent_at desc))[$3::int] - clock_timestamp()) * 1000)::int + $2::int as free_in_ms
       from tms_requests where tenant_id = $1`,
      [tenantId, windowMs, limit],
    );
    if (state!.blocked_ms > 0) return state!.blocked_ms;
    if (state!.used >= limit) return Math.max(state!.free_in_ms, 1);
    await q.query('insert into tms_requests (tenant_id, sent_at) values ($1, clock_timestamp())', [tenantId]);
    return 0;
  });
}

/** The TMS said 429. Every instance must now wait, so the pause is stored on the tenant. */
export async function blockTenant(ctx: Context, tenantId: number, ms: number): Promise<void> {
  await ctx.db.query(
    `update tenants set blocked_until = greatest(blocked_until, clock_timestamp() + $2 * interval '1 millisecond') where id = $1`,
    [tenantId, ms],
  );
}

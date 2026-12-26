import type { Context } from '../context';
import { type TmsTenant, createTmsClient } from '../tms/client';
import { TmsApiError, TmsDeadlineError, TmsNoAnswerError, isRejection } from '../tms/errors';
import type { CallOptions, Ndr } from '../tms/types';

/** Saves NDRs. Running it twice changes nothing. `readAt` is when we asked the TMS. */
export async function saveNdrs(ctx: Context, tenantId: number, ndrs: Ndr[], readAt: Date): Promise<void> {
  if (!ndrs.length) return;
  const unique = [...new Map(ndrs.map((n) => [n.ndr_id, n])).values()];
  await ctx.db.query(
    `with saved as (
       insert into ndrs (tenant_id, ndr_id, awb, brand, reason_code, courier_remark, attempt_no, attempted_at,
                         payment_mode, cod_amount, customer, address, items, status)
       select $1, n.ndr_id, n.awb, n.brand, n.reason_code, n.courier_remark, n.attempt_no, n.attempted_at,
              n.payment_mode, n.cod_amount, n.customer, n.address, n.items, n.status
       from jsonb_to_recordset($2::jsonb) as n(ndr_id text, awb text, brand text, reason_code text, courier_remark text,
              attempt_no int, attempted_at timestamptz, payment_mode text, cod_amount numeric, customer jsonb, address jsonb,
              items jsonb, status text)
       on conflict (tenant_id, ndr_id) do update set
         awb = excluded.awb, brand = excluded.brand, reason_code = excluded.reason_code, courier_remark = excluded.courier_remark,
         attempt_no = excluded.attempt_no, attempted_at = excluded.attempted_at, payment_mode = excluded.payment_mode,
         cod_amount = excluded.cod_amount, customer = excluded.customer, address = excluded.address, items = excluded.items,
         -- We may have closed it after this page was read. The older page must not reopen it.
         status = case when ndrs.closed_by_us_at >= $3 then ndrs.status else excluded.status end,
         last_seen_at = clock_timestamp()
       returning awb, reason_code, (xmax = 0) as is_new
     )
     insert into events (tenant_id, awb, source, type, detail)
     select $1, awb, 'app', 'ndr_imported', jsonb_build_object('reason_code', reason_code) from saved where is_new`,
    [tenantId, JSON.stringify(unique), readAt],
  );
}

/** Reads one shipment's NDR from the TMS, saves it and returns it. Null if the TMS does not know it. */
export async function lookupNdr(ctx: Context, tenant: TmsTenant, awb: string, options?: CallOptions): Promise<Ndr | null> {
  const readAt = ctx.now();
  const ndr = await createTmsClient(ctx, tenant).findNdr(awb, options);
  if (ndr) await saveNdrs(ctx, tenant.id, [ndr], readAt);
  return ndr;
}

/**
 * Continues the sweep of all open NDRs, or starts a new one. The page number is saved after every page, so an
 * interrupted sweep resumes. Returns true when the sweep reached the last page.
 */
export async function continueSweep(ctx: Context, tenant: TmsTenant, stopAt: number): Promise<boolean> {
  const [sweep] = await ctx.db.query(
    `insert into ndr_sweeps (tenant_id, next_page, started_at) values ($1, 1, $2)
     on conflict (tenant_id) do update set
       next_page = case when ndr_sweeps.finished_at is null then ndr_sweeps.next_page else 1 end,
       started_at = case when ndr_sweeps.finished_at is null then ndr_sweeps.started_at else excluded.started_at end,
       finished_at = null
     returning next_page`,
    [tenant.id, ctx.now()],
  );

  const client = createTmsClient(ctx, tenant);
  let readAt = ctx.now();
  try {
    for await (const page of client.ndrPages(sweep!.next_page, { priority: 'polling', deadline: stopAt })) {
      await saveNdrs(ctx, tenant.id, page.data, readAt);
      await ctx.db.query('update ndr_sweeps set next_page = $2, finished_at = $3 where tenant_id = $1', [
        tenant.id, page.next_page ?? 1, page.next_page === null ? ctx.now() : null,
      ]);
      if (page.next_page === null) return true;
      readAt = ctx.now();
    }
  } catch (error) {
    // Out of time, or the TMS is down. The cursor is saved, so the next tick carries on. Anything else is a bug.
    const expected = error instanceof TmsDeadlineError || error instanceof TmsNoAnswerError || error instanceof TmsApiError;
    if (!expected) throw error;
    ctx.log.warn('sweep paused', { tenantId: tenant.id, reason: (error as Error).name, code: isRejection(error) ? error.code : undefined });
  }
  return false;
}

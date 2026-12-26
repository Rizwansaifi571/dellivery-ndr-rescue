import { randomUUID } from 'node:crypto';
import type { Context } from '../context';
import { acquireLease, releaseLease } from '../db/lease';
import { addEvent, saveShipment } from '../events';
import { errorFields } from '../logger';
import { isOptedOut, recordOptOut } from '../opt-outs';
import { checkSlot } from '../rules/dates';
import { type TmsTenant, createTmsClient } from '../tms/client';
import { TmsApiError, TmsDeadlineError, TmsNoAnswerError, isRejection } from '../tms/errors';
import { backoffMs, sleep } from '../util';
import { type Action, type Decision, ENDPOINTS, GROUPS, buildBody, hasLanded, sameOutcome } from './decision';

/**
 * How a customer's decision reaches the TMS exactly once:
 *   1. Save the decision as a row in tms_writes, with a new random key.
 *   2. Take the shipment's lease, so only one worker acts on this shipment.
 *   3. Work through the shipment's unfinished rows, oldest first.
 * A crash, a retry and the background job all go through step 3, so there is one recovery path, not several.
 */

export type WriteResult =
  | { status: 'confirmed'; alreadyDone: boolean }
  | { status: 'rejected'; code: string } // ask the customer again
  | { status: 'unknown' } // saved; the background job will finish it
  | { status: 'blocked' }; // the customer opted out earlier

interface WriteRow {
  seq: number;
  tenant_id: number;
  awb: string;
  conversation_id: string | null;
  action: Action;
  body: string;
  idempotency_key: string;
  status: 'pending' | 'confirmed' | 'rejected' | 'unknown';
  attempts: number;
  last_error: string | null;
}

export async function performDecision(
  ctx: Context,
  tenant: TmsTenant,
  /** `by` is the person who decided, if it was not the customer. */
  input: { awb: string; conversationId?: string | null; decision: Decision; deadline?: number; by?: string },
): Promise<WriteResult> {
  const { awb, decision, conversationId = null } = input;
  const deadline = input.deadline ?? Date.now() + ctx.config.tms.deadlineMs;
  const about = { tenantId: tenant.id, awb, conversationId };

  if (decision.action === 'opt_out') {
    // Our own record comes first: STOP must hold even if the TMS is down.
    await recordOptOut(ctx, tenant.id, awb);
  } else if (await isOptedOut(ctx.db, tenant.id, awb)) {
    await addEvent(ctx.db, { ...about, type: 'write_blocked', detail: { action: decision.action, reason: 'opted_out' } });
    return { status: 'blocked' };
  }

  const seq = await saveDecision(ctx, about, decision, input.by);
  for (;;) {
    const row = await loadWrite(ctx, seq);
    // Whoever held the lease before us may already have finished our row.
    if (row.status === 'confirmed') return { status: 'confirmed', alreadyDone: row.attempts === 0 };
    if (row.status === 'rejected') return { status: 'rejected', code: row.last_error ?? 'UNKNOWN' };
    if (Date.now() >= deadline) return { status: 'unknown' };

    if (await settleShipment(ctx, tenant, awb, deadline)) {
      const after = await loadWrite(ctx, seq);
      if (after.status === 'pending' || after.status === 'unknown') return { status: 'unknown' };
    } else {
      await sleep(250); // someone else is working on this shipment
    }
  }
}

/**
 * Finishes everything unfinished for one shipment. Call it when a customer message arrives, too.
 * Returns false when another worker holds the lease.
 */
export async function settleShipment(ctx: Context, tenant: TmsTenant, awb: string, deadline = Date.now() + ctx.config.tms.deadlineMs): Promise<boolean> {
  if (!(await nextUnfinished(ctx, tenant.id, awb))) return true;
  const lease = `shipment:${tenant.id}:${awb}`;
  // Nothing is sent after the deadline, so a lease that outlives it can never have two active holders.
  const owner = await acquireLease(ctx.db, lease, Math.max(deadline - Date.now(), 0) + 30_000);
  if (!owner) return false;
  try {
    for (let row = await nextUnfinished(ctx, tenant.id, awb); row; row = await nextUnfinished(ctx, tenant.id, awb)) {
      // Stop at a row we cannot settle. Going past it could let an old write land on top of a newer one.
      if (!(await settleWrite(ctx, tenant, row, deadline))) break;
    }
  } finally {
    await releaseLease(ctx.db, lease, owner);
  }
  return true;
}

/** Finishes one row. Returns false if we still do not know what happened. */
async function settleWrite(ctx: Context, tenant: TmsTenant, row: WriteRow, deadline: number): Promise<boolean> {
  const client = createTmsClient(ctx, tenant);
  const options = { priority: 'live', deadline } as const;

  if (row.attempts === 0 && (await alreadyInState(ctx, row))) {
    await finish(ctx, row, 'confirmed', 'write_not_needed');
    return true;
  }

  let attempts = row.attempts;
  let lastError = row.last_error;
  for (let sends = 0; ; sends++) {
    try {
      if (attempts > 0) {
        // It was sent before and may have landed. Always look first; send again only if it is not there.
        const shipment = await client.getShipment(row.awb, options);
        await saveShipment(ctx.db, tenant.id, shipment);
        if (hasLanded(shipment, row.awb, row.action, row.body)) {
          await finish(ctx, row, 'confirmed', 'write_confirmed_by_reading');
          return true;
        }
      }
      if (sends >= ctx.config.tms.maxSends) break;
      if (sends > 0) await sleep(backoffMs(sends, ctx.config.tms.retryBaseMs));

      if (row.action === 'reattempt') {
        // A retry may run hours later, and the TMS would still accept a slot that has passed.
        const check = checkSlot(JSON.parse(row.body), ctx.now(), ctx.config.cutoffs);
        if (!check.ok) {
          await finish(ctx, row, 'rejected', 'write_rejected', check.problem);
          return true;
        }
      }

      // Counted before sending. If we die in between, the next worker knows it has to look first.
      attempts++;
      await ctx.db.query('update tms_writes set attempts = $2, updated_at = clock_timestamp() where seq = $1', [row.seq, attempts]);
      await addWriteEvent(ctx, row, 'write_sent', { attempt: attempts });

      // Same key and same body on every retry, so the TMS can recognise a repeat.
      const answer = await client.sendWrite(row.awb, ENDPOINTS[row.action], row.body, row.idempotency_key, options);
      if (hasLanded(answer, row.awb, row.action, row.body)) {
        await saveShipment(ctx.db, tenant.id, answer);
        await finish(ctx, row, 'confirmed', 'write_confirmed');
        return true;
      }
      lastError = 'ANSWER_DID_NOT_MATCH';
    } catch (error) {
      if (isRejection(error)) {
        await finish(ctx, row, 'rejected', 'write_rejected', error.code);
        return true;
      }
      const { errorName, code } = errorFields(error);
      const unclear = error instanceof TmsNoAnswerError || error instanceof TmsApiError || error instanceof TmsDeadlineError;
      if (!unclear) throw error; // a bug or a database problem; the row stays pending and is recovered later
      lastError = String(code ?? errorName);
      ctx.log.warn('write result unclear', { tenantId: tenant.id, awb: row.awb, writeSeq: row.seq, action: row.action, attempts, code: lastError });
      if (error instanceof TmsDeadlineError || Date.now() >= deadline) break;
    }
  }

  await ctx.db.query(
    `update tms_writes set status = 'unknown', last_error = $2, updated_at = clock_timestamp() where seq = $1 and status in ('pending', 'unknown')`,
    [row.seq, lastError],
  );
  await addWriteEvent(ctx, row, 'write_unknown', { code: lastError });
  return false;
}

/** For the background job: finishes unfinished writes of every shipment until time runs out. */
export async function settleAll(ctx: Context, getTenant: (id: number) => Promise<TmsTenant>, stopAt: number): Promise<number> {
  const shipments = await ctx.db.query(
    `select tenant_id, awb, min(seq) as first from tms_writes where status in ('pending', 'unknown') group by tenant_id, awb order by first limit 100`,
  );
  let settled = 0;
  for (const { tenant_id, awb } of shipments) {
    if (Date.now() >= stopAt) break;
    const before = await ctx.db.query(`select seq from tms_writes where tenant_id = $1 and awb = $2 and status in ('pending', 'unknown')`, [tenant_id, awb]);
    await settleShipment(ctx, await getTenant(tenant_id), awb, Math.min(stopAt, Date.now() + ctx.config.tms.deadlineMs));
    // Nobody is chatting now, so a rejection found here needs a person.
    const done = await ctx.db.query(
      `with finished as (select status, conversation_id from tms_writes where seq = any($1::int[]) and status in ('confirmed', 'rejected')),
            flagged as (update conversations set needs_human = true, updated_at = clock_timestamp()
                        where id in (select conversation_id from finished where status = 'rejected'))
       select status from finished`,
      [before.map((r) => r.seq)],
    );
    settled += done.length;
  }
  return settled;
}

async function saveDecision(ctx: Context, about: { tenantId: number; awb: string; conversationId: string | null }, decision: Decision, by?: string): Promise<number> {
  return ctx.db.tx(async (q) => {
    // Always a new random key. A key built from the content would replay the old answer for A -> B -> A.
    const [row] = await q.query(
      `insert into tms_writes (tenant_id, awb, conversation_id, action, body, idempotency_key) values ($1, $2, $3, $4, $5, $6) returning seq`,
      [about.tenantId, about.awb, about.conversationId, decision.action, buildBody(decision), randomUUID()],
    );
    await addEvent(q, { ...about, type: 'decision_saved', detail: { action: decision.action, ...(by ? { by } : {}) } });
    return row!.seq;
  });
}

async function finish(ctx: Context, row: WriteRow, status: 'confirmed' | 'rejected', event: string, code: string | null = null): Promise<void> {
  await ctx.db.tx(async (q) => {
    const changed = await q.query(
      `update tms_writes set status = $2, last_error = $3, updated_at = clock_timestamp()
       where seq = $1 and status in ('pending', 'unknown') returning seq`,
      [row.seq, status, code],
    );
    if (!changed.length) return;
    if (status === 'confirmed' && (row.action === 'reattempt' || row.action === 'rto')) {
      // These two close the NDR in the TMS. Address, prepaid and opt-out leave it open.
      await q.query(`update ndrs set status = 'closed', closed_by_us_at = $3 where tenant_id = $1 and awb = $2`, [row.tenant_id, row.awb, ctx.now()]);
    }
    await addEvent(q, {
      tenantId: row.tenant_id, awb: row.awb, conversationId: row.conversation_id, type: event,
      detail: { action: row.action, ...(code ? { code } : {}) },
    });
  });
  ctx.log.info(event, { tenantId: row.tenant_id, awb: row.awb, writeSeq: row.seq, action: row.action, status, code });
}

/** True if the last confirmed decision of this kind already has the same outcome, for example after a second "yes". */
async function alreadyInState(ctx: Context, row: WriteRow): Promise<boolean> {
  const [last] = await ctx.db.query<WriteRow>(
    `select action, body from tms_writes where tenant_id = $1 and awb = $2 and status = 'confirmed' and action = any($3::text[]) order by seq desc limit 1`,
    [row.tenant_id, row.awb, GROUPS[row.action]],
  );
  return last !== undefined && sameOutcome(last, row);
}

const addWriteEvent = (ctx: Context, row: WriteRow, type: string, detail: Record<string, unknown>) =>
  addEvent(ctx.db, { tenantId: row.tenant_id, awb: row.awb, conversationId: row.conversation_id, type, detail: { action: row.action, ...detail } });

const loadWrite = async (ctx: Context, seq: number) => (await ctx.db.query<WriteRow>('select * from tms_writes where seq = $1', [seq]))[0]!;

const nextUnfinished = async (ctx: Context, tenantId: number, awb: string) =>
  (await ctx.db.query<WriteRow>(
    `select * from tms_writes where tenant_id = $1 and awb = $2 and status in ('pending', 'unknown') order by seq limit 1`,
    [tenantId, awb],
  ))[0];

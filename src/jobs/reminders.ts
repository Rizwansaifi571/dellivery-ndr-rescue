import { conversationLease, withLease } from '../agent/service';
import { itemName } from '../agent/opening';
import { asLanguage } from '../agent/language';
import { render } from '../agent/templates';
import type { Context } from '../context';
import { acquireLease, releaseLease } from '../db/lease';
import { addEvent } from '../events';
import { istNow } from '../rules/dates';

/**
 * reminder_due_at is set when we open a conversation and cleared by the first answer, so a customer who has replied is
 * never reminded. After the reminder, the same wait applies once more and then a person takes over.
 */
export async function runDueReminders(ctx: Context, stopAt: number): Promise<number> {
  const now = ctx.now();
  const due = await ctx.db.query(
    `select id from conversations where reminder_due_at <= $1 and closed_at is null order by reminder_due_at limit 200`,
    [now],
  );
  let sent = 0;
  for (const { id } of due) {
    if (Date.now() >= stopAt) break;
    const owner = await acquireLease(ctx.db, conversationLease(id), 30_000);
    if (!owner) continue; // the customer is writing right now
    try {
      if (await remindOrHandOver(ctx, id, now)) sent++;
    } finally {
      await releaseLease(ctx.db, conversationLease(id), owner);
    }
  }
  return sent;
}

/**
 * For demos: acts as if the waiting time was over, then runs the same code as the tick. `step` says which wait is meant,
 * so a double click cannot skip from the reminder straight to the desk.
 */
export async function pretendTimeIsUp(ctx: Context, id: string, step: 'reminder' | 'handover'): Promise<boolean> {
  return withLease(ctx, conversationLease(id), Date.now() + 20_000, async () => {
    const now = ctx.now();
    const due = await ctx.db.query(
      `update conversations set reminder_due_at = $2
       where id = $1 and source in ('demo', 'simulated') and reminder_due_at is not null and (reminder_sent_at is null) = $3 returning id`,
      [id, now, step === 'reminder'],
    );
    if (due.length) await remindOrHandOver(ctx, id, now);
    return due.length > 0;
  });
}

async function remindOrHandOver(ctx: Context, id: string, now: Date): Promise<boolean> {
  // Checked again under the lease: the customer may have answered in the meantime.
  const [chat] = await ctx.db.query(
    `select c.*, n.brand, n.items, exists (select 1 from opt_outs o where o.tenant_id = c.tenant_id and o.awb = c.awb) as opted_out
     from conversations c join ndrs n on n.tenant_id = c.tenant_id and n.ndr_id = c.ndr_id
     where c.id = $1 and c.reminder_due_at <= $2 and c.closed_at is null`,
    [id, now],
  );
  if (!chat) return false;
  const about = { tenantId: chat.tenant_id, awb: chat.awb, conversationId: id };

  if (chat.opted_out || chat.human_takeover) {
    await ctx.db.query('update conversations set reminder_due_at = null where id = $1', [id]);
    return false;
  }
  if (chat.reminder_sent_at) {
    await ctx.db.tx(async (q) => {
      await q.query('update conversations set reminder_due_at = null, needs_human = true, updated_at = $2 where id = $1', [id, now]);
      await addEvent(q, { ...about, type: 'needs_human', detail: { reason: 'no_reply' } });
    });
    return false;
  }
  const text = render({ key: 'reminder' }, asLanguage(chat.language) ?? 'en', { brand: chat.brand, item: itemName({ items: chat.items }) }, istNow(now).date);
  await ctx.db.tx(async (q) => {
    // The unique index on messages makes a second reminder impossible, whatever happens here.
    await q.query(`insert into messages (conversation_id, sender, kind, body) values ($1, 'agent', 'reminder', $2)`, [id, text]);
    await q.query('update conversations set reminder_sent_at = $2, reminder_due_at = $3, updated_at = $2 where id = $1', [id, now, new Date(now.getTime() + ctx.config.reminderDelayMs)]);
    await addEvent(q, { ...about, type: 'reminder_sent' });
  });
  return true;
}

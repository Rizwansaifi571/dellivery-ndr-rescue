import { z } from 'zod';
import { conversationLease, withLease } from './agent/service';
import { type ChatView, afterId, getChat } from './chat-api';
import type { Context } from './context';
import type { Queryable } from './db/db';
import { addEvent } from './events';
import { isId, problem, readJson } from './http';
import { allow } from './limits';

/**
 * The browser call for customers who did not answer the reminder. It stands in for a phone provider: no phone rings.
 * It adds only the steps of a call. What the customer says goes through the same /api/chat route as typed text, so the
 * agent, the lease, the clear yes and STOP are the same.
 */
export type CallStatus = 'none' | 'ringing' | 'active' | 'over';
export interface CallView extends ChatView {
  status: CallStatus;
  /** On the keypad the customer types a pincode now, instead of choosing an option. */
  asksPincode: boolean;
}

const STATUS_AFTER: Record<string, CallStatus> = { call_started: 'ringing', call_answered: 'active', call_missed: 'over', call_ended: 'over' };
const STEPS = {
  ring: { from: ['none', 'over'], event: 'call_started' },
  answer: { from: ['ringing'], event: 'call_answered' },
  miss: { from: ['ringing'], event: 'call_missed' }, // declined, or nobody answered
  end: { from: ['active'], event: 'call_ended' },
} as const satisfies Record<string, { from: CallStatus[]; event: string }>;
const stepSchema = z.object({ step: z.enum(['ring', 'answer', 'miss', 'end']) });

async function loadCall(db: Queryable, id: string) {
  const [row] = await db.query(
    `select c.tenant_id, c.awb, c.outcome, c.needs_human, c.agent_state ->> 'asked' as asked,
            (select type from events e where e.conversation_id = c.id and e.type = any($2) order by e.id desc limit 1) as last_step,
            c.reminder_sent_at is not null and c.closed_at is null and not c.human_takeover
              and not exists (select 1 from opt_outs o where o.tenant_id = c.tenant_id and o.awb = c.awb)
              and not exists (select 1 from messages m where m.conversation_id = c.id and m.sender = 'customer') as may_ring
     from conversations c where c.id = $1`,
    [id, Object.keys(STATUS_AFTER)],
  );
  return row ? { ...row, status: STATUS_AFTER[row.last_step] ?? ('none' as CallStatus) } as typeof row & { status: CallStatus } : null;
}

/** Only somebody who did not react to the reminder is called. */
export const mayRing = async (db: Queryable, id: string): Promise<boolean> => Boolean((await loadCall(db, id))?.may_ring);

export async function readCall(ctx: Context, request: Request, id: string): Promise<Response> {
  const chat = await getChat(ctx, id, afterId(request));
  if (!chat) return problem(404, 'unknown_chat');
  const call = (await loadCall(ctx.db, id))!;
  return Response.json({ ...chat, status: call.status, asksPincode: call.asked === 'pincode' } satisfies CallView);
}

export async function stepCall(ctx: Context, request: Request, id: string): Promise<Response> {
  const body = stepSchema.safeParse(await readJson(request));
  if (!body.success) return problem(400, 'bad_step');
  if (!isId(id)) return problem(404, 'unknown_chat');
  const { step } = body.data;
  if (!(await allow(ctx.db, `call:${id}`, 30, 3600))) return problem(429, 'too_many_calls');

  // The same lease as the agent: a call can not end in the middle of an answer.
  return withLease(ctx, conversationLease(id), Date.now() + 20_000, async () => {
    const call = await loadCall(ctx.db, id);
    if (!call) return problem(404, 'unknown_chat');
    const { from, event } = STEPS[step];
    if (call.status === STATUS_AFTER[event]) return readCall(ctx, request, id); // a double click or a reloaded page
    if (!(from as readonly CallStatus[]).includes(call.status) || (step === 'ring' && !call.may_ring)) return problem(409, 'call_not_possible');

    const about = { tenantId: call.tenant_id, awb: call.awb, conversationId: id };
    // Without a result the case goes to a person. If the browser is just closed, the usual wait after the reminder does that.
    const open = (step === 'miss' || step === 'end') && !call.outcome;
    await ctx.db.tx(async (q) => {
      await addEvent(q, { ...about, type: event });
      if (step === 'ring' || step === 'answer') {
        await q.query('update conversations set reminder_due_at = $2 where id = $1 and reminder_due_at is not null', [id, new Date(ctx.now().getTime() + ctx.config.reminderDelayMs)]);
      }
      if (open) {
        await q.query('update conversations set needs_human = true, reminder_due_at = null, updated_at = $2 where id = $1', [id, ctx.now()]);
        if (!call.needs_human) await addEvent(q, { ...about, type: 'needs_human', detail: { reason: event } });
      }
    });
    return readCall(ctx, request, id);
  });
}

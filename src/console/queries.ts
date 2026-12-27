import { z } from 'zod';
import type { Decision } from '../writeback/decision';
import { type Conversation, SOURCES, type Source } from '../agent/service';
import type { Context } from '../context';
import type { Queryable } from '../db/db';
import { addDays, availableSlots, istNow } from '../rules/dates';
import { REASONS, STATUSES, type Status, slotText } from './labels';
import { type Metrics, getMetrics } from './metrics';
import { type Session, mayChange } from './session';
import { type TimelineEntry, shipmentTimeline } from './timeline';

/** Everything the console reads. One combined query set per screen, so a refresh is one request. */

export const PAGE_SIZE = 25;
const optional = <T extends z.ZodType>(type: T) => z.preprocess((v) => (v === '' || v === null ? undefined : v), type.optional().catch(undefined));

export const filterSchema = z.object({
  source: optional(z.enum(SOURCES)),
  period: optional(z.enum(['today', 'week'])),
  status: optional(z.enum(Object.keys(STATUSES) as [Status, ...Status[]])),
  needs: optional(z.literal('1')),
  reason: optional(z.enum(Object.keys(REASONS) as [string, ...string[]])),
  brand: optional(z.string().max(100)),
  language: optional(z.enum(['en', 'hinglish', 'hi', 'ta'])),
  awb: optional(z.string().trim().max(40)),
  /** Without it, chats that need a person come first, the longest wait at the top. "newest" is the time of the last message. */
  sort: optional(z.literal('newest')),
  /** Also counts the chats of each tab of the inbox. */
  tabs: optional(z.literal('1')),
  page: z.coerce.number().int().min(1).max(10_000).catch(1),
});
export type Filters = z.infer<typeof filterSchema>;

/**
 * The console shows its own id for a chat, because the conversation id is the customer's key: whoever has it can write as the
 * customer. The real id works here, too, for the link from a demo. Its owner may already do more than the console shows.
 */
export async function conversationIdOf(db: Queryable, consoleId: string): Promise<string | null> {
  const [row] = await db.query('select id from conversations where console_id = $1 or id = $1', [consoleId]);
  return row?.id ?? null;
}

export interface ListRow {
  id: string;
  awb: string;
  brand: string;
  reason: string;
  language: string;
  status: Status;
  outcome: string | null;
  source: Source;
  needsHuman: boolean;
  needsHumanSince: string | null;
  lastMessage: { from: string; text: string; at: string } | null;
}
export interface Overview {
  rows: ListRow[];
  total: number;
  pageSize: number;
  brands: string[];
  metrics: Metrics;
  /** How many conversations of each source are in the numbers, so that a mix is never silent. */
  mix: Partial<Record<Source, number>>;
  /** Only if asked for. The counts follow every filter except the tabs' own ones, status and "needs a person". */
  tabs?: Record<'all' | 'needs' | 'talking' | 'resolved', number>;
}

// "Resolved" needs a result other than STOP. The order decides which one is shown if several fit.
const STATUS_SQL = `case
  when exists (select 1 from opt_outs o where o.tenant_id = c.tenant_id and o.awb = c.awb) then 'opted_out'
  when c.human_takeover then 'with_person'
  when c.outcome is not null and c.outcome <> 'opt_out' then 'resolved'
  when c.closed_at is not null then 'closed'
  when c.state = 'talking' then 'talking'
  else 'waiting' end`;

export async function getOverview(ctx: Context, filters: Filters): Promise<Overview> {
  const since = periodStart(ctx.now(), filters.period);
  const source = filters.source ?? null;
  // The order is one of two fixed texts, never something from the request.
  const order = (from: string) => filters.sort === 'newest' ? `${from}active_at desc, ${from}id` : `${from}needs_human desc, ${from}needs_human_since, ${from}updated_at desc, ${from}id`;
  const chats = `select c.id, c.console_id, c.awb, c.language, c.outcome, c.source, c.needs_human, c.needs_human_since, c.updated_at,
                        coalesce((select max(m.created_at) from messages m where m.conversation_id = c.id), c.updated_at) as active_at,
                        n.brand, n.reason_code, ${STATUS_SQL} as status
                 from conversations c join ndrs n on n.tenant_id = c.tenant_id and n.ndr_id = c.ndr_id
                 where ($1::text is null or c.source = $1) and ($2::timestamptz is null or c.created_at >= $2)
                   and ($3::text is null or n.reason_code = $3) and ($4::text is null or n.brand = $4)
                   and ($5::text is null or c.language = $5) and ($6::text is null or position(upper($6) in upper(c.awb)) > 0)`;
  const wanted = [source, since, filters.reason ?? null, filters.brand ?? null, filters.language ?? null, filters.awb ?? null];
  const [rows, metrics, mix, brands, tabs] = await Promise.all([
    ctx.db.query(
      `with found as (
         select * from (${chats}) all_chats where (not $7::boolean or needs_human) and ($8::text is null or status = $8)
       ), page as (
         select *, (select count(*) from found)::int as total from found
         order by ${order('')} limit $9 offset $10
       )
       select page.*, last.sender, left(last.body, 160) as body, last.created_at as said_at
       from page left join lateral (select sender, body, created_at from messages where conversation_id = page.id order by messages.id desc limit 1) last on true
       order by ${order('page.')}`,
      [...wanted, filters.needs === '1', filters.status ?? null, PAGE_SIZE, (filters.page - 1) * PAGE_SIZE],
    ),
    getMetrics(ctx.db, ctx.config, { source, since }),
    ctx.db.query('select source, count(*)::int as n from conversations where ($1::text is null or source = $1) and ($2::timestamptz is null or created_at >= $2) group by source', [source, since]),
    ctx.db.query('select distinct n.brand from conversations c join ndrs n on n.tenant_id = c.tenant_id and n.ndr_id = c.ndr_id order by 1'),
    filters.tabs && ctx.db.query(
      `select count(*)::int as all, count(*) filter (where needs_human)::int as needs,
              count(*) filter (where status = 'talking')::int as talking, count(*) filter (where status = 'resolved')::int as resolved
       from (${chats}) all_chats`, wanted),
  ]);
  return {
    rows: rows.map((r) => ({
      id: r.console_id, awb: r.awb, brand: r.brand, reason: r.reason_code, language: r.language, status: r.status, outcome: r.outcome, source: r.source,
      needsHuman: r.needs_human, needsHumanSince: r.needs_human_since?.toISOString() ?? null,
      lastMessage: r.sender ? { from: r.sender, text: r.body, at: r.said_at.toISOString() } : null,
    })),
    total: rows[0]?.total ?? 0,
    pageSize: PAGE_SIZE,
    brands: brands.map((b) => b.brand),
    metrics,
    mix: Object.fromEntries(mix.map((m) => [m.source, m.n])),
    ...(tabs && { tabs: tabs[0] as Overview['tabs'] }),
  };
}

/** Days start at midnight in India. "week" is today and the six days before. */
export function periodStart(now: Date, period: Filters['period']): Date | null {
  if (!period) return null;
  const today = istNow(now).date;
  return new Date(`${period === 'today' ? today : addDays(today, -6)}T00:00:00+05:30`);
}

export interface Details {
  /** Changes whenever anything on the page changed. */
  version: string;
  id: string;
  awb: string;
  brand: string;
  item: string;
  codAmount: number | null;
  reason: string;
  courierRemark: string | null;
  attemptedAt: string;
  language: string;
  source: Source;
  needsHuman: boolean;
  takenOver: boolean;
  optedOut: boolean;
  closed: boolean;
  mayChange: boolean;
  customer: { name: string | null; phone: string };
  address: string;
  collected: { label: string; value: string }[];
  shipment: { status: string; paymentMode: string; nextAttempt: string | null; address: string; readAt: string } | null;
  slots: { date: string; slot: string }[];
  messages: { id: number; from: 'customer' | 'agent' | 'human'; text: string; at: string }[];
  timeline: TimelineEntry[];
}

/** One conversation with everything around it. Returns 'unchanged' if the caller already has this version. */
export async function getDetails(ctx: Context, session: Session, id: string, known: string | null): Promise<Details | 'unchanged' | null> {
  const [chat] = await ctx.db.query<Conversation & Record<string, any>>(
    `select c.*, n.brand, n.reason_code, n.items, n.customer, n.address, n.cod_amount, n.courier_remark, n.attempted_at,
            exists (select 1 from opt_outs o where o.tenant_id = c.tenant_id and o.awb = c.awb) as opted_out, to_jsonb(s) as shipment,
            concat_ws('-', extract(epoch from c.updated_at), extract(epoch from c.needs_human_since), extract(epoch from s.read_at),
              (select max(m.id) from messages m where m.conversation_id = c.id),
              (select max(e.id) from events e where e.tenant_id = c.tenant_id and e.awb = c.awb)) as version
     from conversations c join ndrs n on n.tenant_id = c.tenant_id and n.ndr_id = c.ndr_id
     left join shipments s on s.tenant_id = c.tenant_id and s.awb = c.awb
     where c.id = $1`,
    [id],
  );
  if (!chat) return null;
  if (chat.version === known) return 'unchanged';
  const [messages, timeline] = await Promise.all([
    ctx.db.query('select id::int as id, sender, body, created_at from messages where conversation_id = $1 order by messages.id limit 1000', [id]),
    shipmentTimeline(ctx.db, chat.tenant_id, chat.awb, ctx.config.costs.usdInr),
  ]);
  const s = chat.shipment;
  return {
    version: chat.version, id: chat.console_id, awb: chat.awb, brand: chat.brand, item: chat.items[0]?.name ?? 'order', codAmount: chat.cod_amount,
    reason: chat.reason_code, courierRemark: chat.courier_remark, attemptedAt: chat.attempted_at.toISOString(), language: chat.language, source: chat.source,
    needsHuman: chat.needs_human, takenOver: chat.human_takeover, optedOut: chat.opted_out, closed: Boolean(chat.closed_at),
    mayChange: mayChange(session, chat.source),
    customer: { name: chat.customer.name ?? null, phone: maskPhone(chat.customer.phone) },
    address: addressText(chat.address),
    collected: collected(chat.agent_state),
    shipment: s && {
      status: s.status, paymentMode: s.payment_mode, nextAttempt: s.next_attempt ? slotText(s.next_attempt) : null,
      address: addressText(s.address), readAt: new Date(s.read_at).toISOString(),
    },
    slots: availableSlots(ctx.now(), ctx.config.cutoffs),
    messages: messages.map((m) => ({ id: m.id, from: m.sender, text: m.body, at: m.created_at.toISOString() })),
    timeline,
  };
}

/** Only the last three digits ever leave the server. */
export function maskPhone(phone: string | null | undefined): string {
  const digits = (phone ?? '').replace(/\D/g, '');
  return digits.length >= 10 ? `••••• ••${digits.slice(-3)}` : 'hidden';
}

const addressText = (a: Record<string, any> | null) =>
  a ? [a.line1, a.landmark && `near ${a.landmark}`, a.city, a.pincode].filter(Boolean).join(', ') : '';

/** What the agent has understood so far, for a person who joins the chat. */
function collected(state: Conversation['agent_state'] | null): Details['collected'] {
  if (!state) return [];
  const { day, slot, anytime, address, prepaid, returnIt, booked, pending, note } = state;
  const found: [string, string | null | undefined | false][] = [
    ['Booked', booked && slotText(booked)],
    ['Wants', day && slot ? slotText({ date: day, slot }) : (day && slotText({ date: day, slot: 'time open' })) || slot || (anytime && 'Any time')],
    ['New address', address.active && [address.line1, address.landmark && `near ${address.landmark}`, address.city, address.pincode].filter(Boolean).join(', ')],
    ['Pincode problem', address.active && address.badPincode && address.problem && `${address.badPincode} ${address.problem === 'NOT_SERVICEABLE' ? 'is not served' : 'does not have 6 digits'}`],
    ['Payment', prepaid && 'Wants to pay online'],
    ['Note for the courier', note],
    ['Return', returnIt && 'Wants to return it'],
    ['Waiting for a yes to', pending && describeDecision(pending)],
  ];
  return found.flatMap(([label, value]) => (value ? [{ label, value }] : []));
}

function describeDecision(d: Decision): string {
  switch (d.action) {
    case 'reattempt': return slotText(d);
    case 'address': return 'New address';
    case 'prepaid': return 'Prepaid switch';
    case 'rto': return 'Return';
    case 'opt_out': return 'Opt-out';
  }
}

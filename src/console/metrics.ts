import type { Config } from '../config';
import type { Queryable } from '../db/db';
import type { Source } from '../agent/service';

/** Every number counts conversations that were opened in the chosen period, from the chosen source. */
export interface Metrics {
  contacted: number;
  replied: number;
  resolved: number;
  rescued: number;
  returned: number;
  optedOut: number;
  needsHuman: number;
  /** Median seconds from our first message, and from the failed attempt, to the first confirmed result. */
  secondsFromFirstMessage: number | null;
  secondsFromFailedAttempt: number | null;
  llmRs: number;
  messagingRs: number;
  rsPerRescue: number | null;
}

/** US dollars per million tokens on the paid plans, checked 27 Dec 2026. We run on free plans, so this is what it would cost. */
export const TOKEN_PRICES: Record<string, { input: number; output: number }> = {
  gemini: { input: 0.3, output: 2.5 },
  groq: { input: 0.17, output: 0.36 },
};

/** What one AI answer would cost on the paid plan, in rupees. */
export function tokenRs(provider: string, input: number, output: number, usdInr: number): number {
  const price = TOKEN_PRICES[provider] ?? { input: 0, output: 0 };
  return ((input * price.input + output * price.output) / 1_000_000) * usdInr;
}

export async function getMetrics(db: Queryable, config: Config, scope: { source: Source | null; since: Date | null }): Promise<Metrics> {
  const params = [scope.source, scope.since];
  const [[m], tokens] = await Promise.all([db.query(METRICS_SQL, params), db.query(TOKENS_SQL, params)]);
  const llmRs = tokens.reduce((sum, t) => sum + tokenRs(t.provider, t.input, t.output, config.costs.usdInr), 0);
  const messagingRs = m!.contacted * config.costs.messagingRs;
  return {
    contacted: m!.contacted, replied: m!.replied, resolved: m!.resolved, rescued: m!.rescued, returned: m!.returned,
    optedOut: m!.opted_out, needsHuman: m!.needs_human,
    secondsFromFirstMessage: m!.from_first_message, secondsFromFailedAttempt: m!.from_failed_attempt,
    llmRs, messagingRs, rsPerRescue: m!.rescued_shipments ? (llmRs + messagingRs) / m!.rescued_shipments : null,
  };
}

const SCOPE = `($1::text is null or c.source = $1) and ($2::timestamptz is null or c.created_at >= $2)`;

const TOKENS_SQL = `
  select l.provider, coalesce(sum(l.input_tokens), 0)::float as input, coalesce(sum(l.output_tokens), 0)::float as output
  from conversations c join llm_calls l on l.conversation_id = c.id where ${SCOPE} group by l.provider`;

const METRICS_SQL = `
  with facts as (
    select c.id, c.tenant_id, c.awb, c.needs_human, n.attempted_at,
      (select min(created_at) from messages m where m.conversation_id = c.id and m.sender = 'agent') as contacted_at,
      exists (select 1 from messages m where m.conversation_id = c.id and m.sender = 'customer') as replied,
      exists (select 1 from opt_outs o where o.tenant_id = c.tenant_id and o.awb = c.awb) as opted_out,
      (select min(w.updated_at) from tms_writes w
        where w.conversation_id = c.id and w.status = 'confirmed' and w.action <> 'opt_out') as resolved_at,
      exists (select 1 from tms_writes w
        where w.conversation_id = c.id and w.status = 'confirmed' and w.action in ('reattempt', 'address', 'prepaid')) as fixed,
      -- Is the parcel going back now? A return counts until a later re-attempt undoes it, whoever made either of them.
      coalesce((select last.returned from (
          select w.updated_at as at, w.action = 'rto' as returned from tms_writes w
            where w.tenant_id = c.tenant_id and w.awb = c.awb and w.status = 'confirmed' and w.action in ('reattempt', 'rto')
          union all
          select e.occurred_at, e.type = 'RTO_CONFIRMED' from events e
            where e.tenant_id = c.tenant_id and e.awb = c.awb and e.source = 'tms' and e.type in ('REATTEMPT_SCHEDULED', 'RTO_CONFIRMED')
        ) last order by last.at desc limit 1), false) as returned
    from conversations c join ndrs n on n.tenant_id = c.tenant_id and n.ndr_id = c.ndr_id
    where ${SCOPE}
  ), contacted as (select * from facts where contacted_at is not null)
  select count(*)::int as contacted,
    count(*) filter (where replied)::int as replied,
    count(*) filter (where resolved_at is not null)::int as resolved,
    count(*) filter (where fixed and not returned)::int as rescued,
    count(distinct (tenant_id, awb)) filter (where fixed and not returned)::int as rescued_shipments,
    count(*) filter (where returned)::int as returned,
    count(*) filter (where opted_out)::int as opted_out,
    count(*) filter (where needs_human)::int as needs_human,
    (percentile_cont(0.5) within group (order by extract(epoch from resolved_at - contacted_at)::float) filter (where resolved_at is not null))::float as from_first_message,
    (percentile_cont(0.5) within group (order by extract(epoch from resolved_at - attempted_at)::float) filter (where resolved_at is not null))::float as from_failed_attempt
  from contacted`;

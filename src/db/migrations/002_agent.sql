-- What the agent has collected so far and the summary that waits for a yes. See src/agent/state.ts.
alter table conversations add column agent_state jsonb;

-- Keyed hash of the phone number, so that outreach can skip a customer who said STOP on another shipment.
alter table opt_outs add column phone_hash text;
create index opt_outs_by_phone on opt_outs (tenant_id, phone_hash);

-- One row per LLM call, for cost reports. Never any message text.
create table llm_calls (
  id              bigint generated always as identity primary key,
  conversation_id uuid references conversations(id),
  provider        text not null,
  model           text not null,
  input_tokens    int,
  output_tokens   int,
  ms              int not null,
  ok              boolean not null,
  error           text,
  created_at      timestamptz not null default clock_timestamp()
);

-- A provider that is out of quota is skipped until this time, by every instance.
create table llm_pauses (
  provider     text primary key,
  paused_until timestamptz not null
);

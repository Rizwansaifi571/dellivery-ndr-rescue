-- Where a conversation comes from, so that demo and simulated chats are never mixed silently with real ones.
alter table conversations add column source text not null default 'test_hook'
  check (source in ('pilot', 'demo', 'test_hook', 'simulated'));
update conversations set source = 'pilot' where tenant_id in (select id from tenants where poll_enabled);
-- Name of a simulated chat, so that the seed script can be stopped and run again.
alter table conversations add column source_ref text unique;

-- Since when a person is needed. The console shows the longest wait first.
alter table conversations add column needs_human_since timestamptz;
update conversations set needs_human_since = updated_at where needs_human;
create function note_needs_human() returns trigger language plpgsql as $$
begin
  if new.needs_human and not old.needs_human then new.needs_human_since := clock_timestamp(); end if;
  if not new.needs_human then new.needs_human_since := null; end if;
  return new;
end $$;
create trigger conversations_needs_human before update on conversations
  for each row execute function note_needs_human();

create index conversations_console on conversations (needs_human desc, needs_human_since, updated_at desc);
create index conversations_by_source on conversations (source, created_at);
create index tms_writes_by_conversation on tms_writes (conversation_id);
create index llm_calls_by_conversation on llm_calls (conversation_id);

-- The browser gives each message an id, so a retry or a double click is stored and handled once.
alter table messages add column client_id uuid;
alter table messages add column handled boolean not null default false;
create unique index one_message_per_client_id on messages (conversation_id, client_id) where client_id is not null;

-- The shipment as the TMS last showed it to us.
create table shipments (
  tenant_id    int not null references tenants(id),
  awb          text not null,
  status       text not null,
  payment_mode text not null,
  next_attempt jsonb,
  address      jsonb,
  opted_out    boolean not null,
  read_at      timestamptz not null default clock_timestamp(),
  primary key (tenant_id, awb)
);

-- Counters for limits such as "30 demos an hour". One row per limit and time window.
create table action_counts (
  name         text not null,
  window_start timestamptz not null,
  count        int not null,
  primary key (name, window_start)
);

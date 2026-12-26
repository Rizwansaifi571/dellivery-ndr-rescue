-- One row per TMS key. Eval tests bring their own keys, so all data belongs to a tenant.
create table tenants (
  id             int generated always as identity primary key,
  name           text not null,
  key_encrypted  text not null,
  key_hash       text not null unique,           -- finds a tenant by key without decrypting
  poll_enabled   boolean not null default false, -- only our own tenant is polled; never spend a tester's quota
  blocked_until  timestamptz,                    -- set from Retry-After on a 429
  created_at     timestamptz not null default clock_timestamp()
);

-- Rate limiter memory: one row per request sent to the TMS in the last window.
create table tms_requests (
  tenant_id int not null references tenants(id),
  sent_at   timestamptz not null
);
create index tms_requests_recent on tms_requests (tenant_id, sent_at);

-- Short-lived locks for shipments and jobs. They expire, so a dead function never blocks us for good.
create table leases (
  name       text primary key,
  owner      uuid not null,
  expires_at timestamptz not null
);

create table ndrs (
  tenant_id      int not null references tenants(id),
  ndr_id         text not null,
  awb            text not null,
  brand          text not null,
  reason_code    text not null,
  courier_remark text,
  attempt_no     int,
  attempted_at   timestamptz not null,
  payment_mode   text,
  cod_amount     int,
  customer       jsonb not null,
  address        jsonb not null,
  items          jsonb not null,
  status         text not null check (status in ('open', 'closed')),
  closed_by_us_at timestamptz,                   -- stops a page read earlier from reopening it
  first_seen_at  timestamptz not null default clock_timestamp(),
  last_seen_at   timestamptz not null default clock_timestamp(),
  primary key (tenant_id, ndr_id)
);
create index ndrs_by_awb on ndrs (tenant_id, awb, attempted_at desc);
create index ndrs_open on ndrs (tenant_id, attempted_at desc) where status = 'open';

-- Where the current sweep of open NDRs has got to, so the next tick can resume it.
create table ndr_sweeps (
  tenant_id   int primary key references tenants(id),
  next_page   int not null,
  started_at  timestamptz not null,
  finished_at timestamptz
);

create table conversations (
  id               uuid primary key,
  tenant_id        int not null references tenants(id),
  awb              text not null,
  ndr_id           text not null,
  state            text not null default 'new',
  language         text,
  outcome          text,
  needs_human      boolean not null default false,
  human_takeover   boolean not null default false,
  reminder_due_at  timestamptz,
  reminder_sent_at timestamptz,
  created_at       timestamptz not null default clock_timestamp(),
  updated_at       timestamptz not null default clock_timestamp(),
  closed_at        timestamptz,
  foreign key (tenant_id, ndr_id) references ndrs (tenant_id, ndr_id)
);
-- A shipment can have only one live conversation, so a customer is never contacted twice in parallel.
create unique index one_live_conversation on conversations (tenant_id, awb) where closed_at is null;
create index conversations_reminders on conversations (reminder_due_at)
  where reminder_sent_at is null and closed_at is null;

create table messages (
  id              bigint generated always as identity primary key,
  conversation_id uuid not null references conversations(id),
  sender          text not null check (sender in ('customer', 'agent', 'human')),
  kind            text not null default 'chat' check (kind in ('chat', 'opening', 'reminder')),
  body            text not null,
  created_at      timestamptz not null default clock_timestamp()
);
create index messages_by_conversation on messages (conversation_id, id);
-- "Exactly one reminder" is guaranteed here, not only in code.
create unique index one_opening_and_reminder on messages (conversation_id, kind) where kind <> 'chat';

-- One row per customer decision. It is saved BEFORE anything is sent to the TMS.
create table tms_writes (
  seq             int generated always as identity primary key, -- decisions run in this order
  tenant_id       int not null references tenants(id),
  awb             text not null,
  conversation_id uuid references conversations(id),
  action          text not null check (action in ('reattempt', 'address', 'prepaid', 'rto', 'opt_out')),
  body            text not null,                 -- the exact JSON, so a retry sends the same bytes
  idempotency_key uuid not null unique,
  status          text not null default 'pending'
                  check (status in ('pending', 'confirmed', 'rejected', 'unknown')),
  attempts        int not null default 0,        -- 0 means it was certainly never sent
  last_error      text,
  created_at      timestamptz not null default clock_timestamp(),
  updated_at      timestamptz not null default clock_timestamp()
);
create index tms_writes_by_shipment on tms_writes (tenant_id, awb, seq);
create index tms_writes_unfinished on tms_writes (tenant_id, awb, seq) where status in ('pending', 'unknown');

-- Timeline of everything that happened to a shipment, ours and the TMS's.
create table events (
  id              bigint generated always as identity primary key,
  tenant_id       int not null references tenants(id),
  awb             text not null,
  conversation_id uuid references conversations(id),
  source          text not null check (source in ('tms', 'app')),
  type            text not null,
  detail          jsonb not null default '{}',
  occurred_at     timestamptz not null default clock_timestamp()
);
create index events_by_shipment on events (tenant_id, awb, occurred_at, id);
-- The same TMS timeline entry can be read many times but is stored once.
create unique index tms_events_once on events (tenant_id, awb, type, occurred_at) where source = 'tms';

create function events_are_append_only() returns trigger language plpgsql as $$
begin
  raise exception 'events is append-only';
end $$;
create trigger events_append_only before update or delete on events
  for each row execute function events_are_append_only();

-- Our permanent record of STOP. The TMS keeps opted-out NDRs open, so we cannot rely on it.
create table opt_outs (
  tenant_id  int not null references tenants(id),
  awb        text not null,
  created_at timestamptz not null default clock_timestamp(),
  primary key (tenant_id, awb)
);

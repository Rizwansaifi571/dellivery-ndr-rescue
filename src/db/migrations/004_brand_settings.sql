-- What each brand allows. A brand without a row uses the default in src/brands.ts.
create table brand_settings (
  brand      text primary key,
  tone       text not null check (tone in ('friendly', 'formal')),
  actions    text[] not null check (actions <@ array['reattempt', 'address', 'prepaid', 'rto']),
  languages  text[] not null check (cardinality(languages) > 0 and languages <@ array['en', 'hinglish', 'hi', 'ta'])
);

-- Every change with its author. Rows are only ever added.
create table brand_changes (
  id         bigint generated always as identity primary key,
  brand      text not null,
  changed_by text not null,
  before     jsonb not null,
  after      jsonb not null,
  changed_at timestamptz not null default clock_timestamp()
);
create index brand_changes_by_brand on brand_changes (brand, id desc);

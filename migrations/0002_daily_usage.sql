-- What each signed-in person used each day. `day` is a calendar day in the
-- app's reset time zone (see src/lib/take/usage.server.ts).
create table if not exists daily_usage (
  user_id text not null,
  day text not null,
  kind text not null,
  used integer not null default 0,
  refunded integer not null default 0,
  primary key (user_id, day, kind)
);

-- One row per request, so a retry is not counted twice and a failed request can
-- be given back once. `id` is a shoot's job id or `clip:<xAI request id>`.
create table if not exists usage_entry (
  user_id text not null,
  id text not null,
  kind text not null,
  day text not null,
  attempts integer not null default 1,
  created_at timestamptz not null default now(),
  primary key (user_id, id)
);
create index if not exists usage_entry_created_idx on usage_entry (created_at);

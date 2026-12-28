-- Accounts allowed to spend the app's own xAI key. Everyone else needs credits
-- of their own. Accounts that signed in before this rule existed are the
-- owner's. On a new database, the first account to create something is.
create table if not exists app_owner (
  user_id text not null primary key,
  created_at timestamptz not null default now()
);
insert into app_owner (user_id) select "id" from "user" on conflict do nothing;

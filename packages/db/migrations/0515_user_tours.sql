-- LIB-5 (#2080): which short tours of Studio a person was offered, and where they left one (docs/agents/tours.md). A tour that has a row is not offered
-- again.
--
-- user_tours.step: the step at which they left it; empty when they were offered it, or when it is over. address: the page on which that step stood, such
-- as `o/acme/studio/store`, without its query. quiet: they want no tour to come by itself any more.
--
-- A person's table, not an organisation's (GLOBAL_TABLES.md): whoever works in two organisations has seen a tour in both. Row-level security on
-- `user_id = app.user_id`, which a transaction of an organisation sets too. Rows go with the person (the cascade when the account is deleted, OPS-07).
--
-- Expand only: a new table.

create table user_tours (
  user_id uuid not null references users(id) on delete cascade,
  tour text not null check (tour ~ '^[a-z_]{1,40}$'),
  step text check (step ~ '^[a-z_]{1,40}$'),
  address text check (length(address) between 1 and 500),
  quiet boolean not null default false,
  changed_at timestamptz not null default now(),
  primary key (user_id, tour),
  check (address is null or step is not null)
);
alter table user_tours enable row level security;
alter table user_tours force row level security;
create policy user_isolation on user_tours
  using (user_id = nullif(current_setting('app.user_id', true), '')::uuid)
  with check (user_id = nullif(current_setting('app.user_id', true), '')::uuid);
create policy platform_roles on user_tours as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on user_tours as permissive for select to nexgile_backup using (true);
revoke delete, truncate on user_tours from nexgile_app;

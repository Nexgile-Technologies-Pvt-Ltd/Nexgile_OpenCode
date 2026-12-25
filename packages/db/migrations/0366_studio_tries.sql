-- STU-10 (#1411): tries of a draft (apps/platform-api/src/studio/tries, docs/agents/try-a-draft.md). A try is an order for a connected Runtime
-- (studio_runtime_orders, 0359), and has the same id. Everything here goes with the order after 30 days.
--
-- studio_tries: what the page needs to know of a try beside its order. group_id: the tries that were started together, with the same input
-- and several models: the id of the first of them. model: the role of the model that every agent gets; null: those of the package.
-- from_try, from_step: it began at a step of an earlier try. ended: how the run ended. changes: counts up with everything that is written of
-- the try, so that a page that has seen the number n asks for what came after it. stored_bytes, is_cut: what its steps take, and whether
-- something of them is not kept because it is too much.
--
-- studio_try_steps: what the Runtime told of a step the last time: its input and output, what decided, what a model or a system answered. It is
-- encrypted with the organisation's key. key_hash: the SHA-256 of the key of the step in its run, which can have a value of the data in it.
-- place: the order in which the steps began. change: the number of `changes` when it was written.
--
-- studio_try_said: what a person said to the try while it ran: an answer to a question that a made-up person gets there, or "go on now".
-- heard_at, problem_encrypted: the Runtime took it, or said why it did not. An approval of real work is never in this table.
--
-- Tenant convention: org_id, row-level security enabled and forced, the org_isolation, platform_roles, backup_read and guest_limit policies,
-- keys starting with org_id. Expand only: three new tables.
create table studio_tries (
  id uuid not null,
  org_id uuid not null,
  project_id uuid not null,
  group_id uuid not null,
  start_kind text not null check (start_kind in ('workflow', 'agent')),
  start_id text not null check (start_id ~ '^[a-z0-9][a-z0-9-]{0,99}$'),
  model text check (model ~ '^[a-z0-9][a-z0-9-]{0,99}$'),
  from_try uuid,
  from_step text check (from_step ~ '^[a-z0-9][a-z0-9-]{0,99}$'),
  ended text check (ended in ('done', 'failed', 'overdue', 'canceled')),
  cost_usd numeric check (cost_usd >= 0),
  changes integer not null default 0 check (changes >= 0),
  stored_bytes bigint not null default 0 check (stored_bytes >= 0),
  is_cut boolean not null default false,
  primary key (org_id, id),
  check (from_try is null or from_step is not null),
  foreign key (org_id, id) references studio_runtime_orders (org_id, id) on delete cascade,
  foreign key (org_id, project_id) references studio_projects (org_id, id) on delete cascade,
  foreign key (org_id, from_try) references studio_tries (org_id, id) on delete set null (from_try)
);
create index studio_tries_project on studio_tries (org_id, project_id, id desc);
create index studio_tries_from on studio_tries (org_id, from_try) where from_try is not null;
alter table studio_tries enable row level security;
alter table studio_tries force row level security;
create policy org_isolation on studio_tries
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on studio_tries as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on studio_tries as permissive for select to nexgile_backup using (true);
create policy guest_limit on studio_tries as restrictive for select to nexgile_app using ((select public.guest_open()));

create table studio_try_steps (
  org_id uuid not null,
  try_id uuid not null,
  key_hash bytea not null check (octet_length(key_hash) = 32),
  place integer not null check (place >= 0),
  change integer not null check (change >= 1),
  step_encrypted bytea not null check (octet_length(step_encrypted) <= 9437184),
  primary key (org_id, try_id, key_hash),
  foreign key (org_id, try_id) references studio_tries (org_id, id) on delete cascade
);
create index studio_try_steps_change on studio_try_steps (org_id, try_id, change);
alter table studio_try_steps enable row level security;
alter table studio_try_steps force row level security;
create policy org_isolation on studio_try_steps
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on studio_try_steps as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on studio_try_steps as permissive for select to nexgile_backup using (true);
create policy guest_limit on studio_try_steps as restrictive for select to nexgile_app using ((select public.guest_open()));

create table studio_try_said (
  org_id uuid not null,
  try_id uuid not null,
  number integer not null check (number >= 1),
  said_encrypted bytea not null check (octet_length(said_encrypted) <= 1052672),
  said_by uuid references users(id) on delete set null,
  said_at timestamptz not null,
  heard_at timestamptz,
  problem_encrypted bytea check (octet_length(problem_encrypted) <= 32768),
  primary key (org_id, try_id, number),
  check (problem_encrypted is null or heard_at is not null),
  foreign key (org_id, try_id) references studio_tries (org_id, id) on delete cascade
);
alter table studio_try_said enable row level security;
alter table studio_try_said force row level security;
create policy org_isolation on studio_try_said
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on studio_try_said as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on studio_try_said as permissive for select to nexgile_backup using (true);
create policy guest_limit on studio_try_said as restrictive for select to nexgile_app using ((select public.guest_open()));

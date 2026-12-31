-- CTL-12 (#2392): what a person used by chat and thread, in money and in time (docs/cloud/budgets.md).
--
-- spend_entries.work_ms: how long an agent worked. A turn that ended has a row of its own, with this and without costs.
-- spend_places: the name of each chat in which somebody used something, as their workspace said it with an answer, and the thread that it belongs to. A row
--   for each person: only they read it, it goes with their account, and it stays when the workspace is deleted, so that what was used there keeps its name.
-- users.quiet_use_sign: the sign at the box where one writes comes near the end of a budget only, not from its warning on. It is shown to nobody else.
--
-- Tenant convention: org_id, row-level security enabled and forced, the org_isolation, platform_roles and backup_read policies.
-- Expand only.
alter table spend_entries add column work_ms bigint not null default 0 check (work_ms >= 0);

alter table users add column quiet_use_sign boolean not null default false;

create table spend_places (
  org_id uuid not null references organizations(id) on delete cascade,
  user_id uuid not null references users(id) on delete cascade,
  workspace_id uuid not null,
  session_id text not null check (char_length(session_id) between 1 and 200),
  thread_id text check (char_length(thread_id) between 1 and 200),
  runner_project_id text check (char_length(runner_project_id) between 1 and 200),
  title text check (char_length(title) between 1 and 200),
  at timestamptz not null,
  primary key (org_id, user_id, workspace_id, session_id)
);
create index spend_places_user_id_idx on spend_places (user_id);
create index spend_places_old_idx on spend_places (at);

alter table spend_places enable row level security;
alter table spend_places force row level security;
create policy org_isolation on spend_places using (org_id = nullif(current_setting('app.org_id', true), '')::uuid) with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on spend_places as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on spend_places as permissive for select to nexgile_backup using (true);

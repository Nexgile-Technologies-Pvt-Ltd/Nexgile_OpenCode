-- CWK-2: the six steps of a cloud run that builds a work item (apps/platform-api/src/handoff/steps.ts), so that everybody can
-- follow it: plan, build, a second agent checks, tests, tries it out, pull request.
--
-- work_item_run_steps: one row for each step of each round. A round is one pass of the run: the first one, and one more each
-- time a person asks for a change (work_item_run_changes); a later round has no plan. `seconds` is how long the step was at work
-- before `active_since`, which is null while nothing works on it. `numbers` holds counts only (files, lines, tests). `summary` is
-- one or two sentences, secrets masked. `posted_at` (the plan) says that it is on the item as a comment, so it is there once.
-- A run without rows is one without steps (a cloud task, one that only reads, every run before this migration).
--
-- work_item_run_changes: what a person asked to be changed, which begins the round of the row.
--
-- work_item_runs.round: the round the run is in. steps_at: when the last report of steps was made, so an older one is ignored.
--
-- Tenant convention: org_id, row-level security enabled and forced, the org_isolation, platform_roles, backup_read and
-- area_limit policies, indexes starting with org_id. Rows go with their run. Expand only.

alter table work_item_runs add column round int not null default 1 check (round between 1 and 100);
alter table work_item_runs add column steps_at timestamptz;

create table work_item_run_steps (
  org_id uuid not null references organizations(id) on delete cascade,
  run_id uuid not null,
  round int not null check (round between 1 and 100),
  step text not null check (step in ('plan', 'build', 'check', 'tests', 'try', 'pull_request')),
  state text not null default 'waits' check (state in ('waits', 'running', 'done', 'not_possible', 'failed', 'stopped')),
  reason text check (char_length(reason) between 1 and 40),
  started_at timestamptz,
  ended_at timestamptz,
  active_since timestamptz check (active_since is null or state = 'running'),
  seconds int not null default 0 check (seconds >= 0),
  summary text check (char_length(summary) between 1 and 300),
  numbers jsonb not null default '{}'::jsonb check (jsonb_typeof(numbers) = 'object' and octet_length(numbers::text) <= 1000),
  cost_usd numeric(12, 4) not null default 0 check (cost_usd >= 0),
  posted_at timestamptz,
  updated_at timestamptz not null default now(),
  primary key (org_id, run_id, round, step),
  foreign key (org_id, run_id) references work_item_runs (org_id, id) on delete cascade
);
alter table work_item_run_steps enable row level security;
alter table work_item_run_steps force row level security;
create policy org_isolation on work_item_run_steps
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on work_item_run_steps as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on work_item_run_steps as permissive for select to nexgile_backup using (true);
create policy area_limit on work_item_run_steps as restrictive for select to nexgile_app using ((select public.area_open())
  or exists (select 1 from public.work_item_runs r where r.org_id = work_item_run_steps.org_id and r.id = work_item_run_steps.run_id));

create table work_item_run_changes (
  org_id uuid not null references organizations(id) on delete cascade,
  run_id uuid not null,
  round int not null check (round between 2 and 100),
  text text not null check (char_length(text) between 1 and 4000),
  asked_by uuid references users(id) on delete set null,
  created_at timestamptz not null default now(),
  primary key (org_id, run_id, round),
  foreign key (org_id, run_id) references work_item_runs (org_id, id) on delete cascade
);
alter table work_item_run_changes enable row level security;
alter table work_item_run_changes force row level security;
create policy org_isolation on work_item_run_changes
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on work_item_run_changes as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on work_item_run_changes as permissive for select to nexgile_backup using (true);
create policy area_limit on work_item_run_changes as restrictive for select to nexgile_app using ((select public.area_open())
  or exists (select 1 from public.work_item_runs r where r.org_id = work_item_run_changes.org_id and r.id = work_item_run_changes.run_id));

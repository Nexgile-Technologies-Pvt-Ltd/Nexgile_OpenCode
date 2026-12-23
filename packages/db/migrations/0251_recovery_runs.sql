-- RPO-7.1 (#979): long recovery runs (apps/platform-api/src/specs/recovery, docs/specs/recovery-runs.md): the documents of
-- a large product written from its code, one area after another, without a person who says "continue".
--
-- recovery_runs: what a run may cost (budget_usd, set by an admin of the project) and did cost (spent_usd), its state and,
-- while it is paused, why. repositories: what the plan found in each connected repository when it was made: the commit, how
-- many files count as code and are planned, and which are left out and why (RecoveryRepository of
-- @nexgile/platform-client). repository_ids: the connections a person chose; null: all of them. One run of a project has not
-- ended (the unique index).
--
-- recovery_areas: the areas in the order of the run (position). paths: the folders and files of the area with how many
-- files each has. reason: what a person wrote who left it out. commit_sha: the commit its files were read at (of the plan
-- while it waits). cost_usd, tries, last_error and documents (how many it proposed) are of the work on it. changed_files: once
-- the run ended, how many of its files changed since. repository_name stays when the repository is disconnected.
--
-- Tenant convention: org_id, row-level security enabled and forced, the org_isolation, platform_roles and backup_read
-- policies, indexes starting with org_id. Everything goes with the project. Expand only.
create table recovery_runs (
  id uuid primary key,
  org_id uuid not null,
  project_id uuid not null,
  state text not null check (state in ('planning', 'planned', 'running', 'paused', 'done', 'stopped', 'failed')),
  pause text check (pause in ('person', 'budget', 'daily_limit', 'failures', 'agent_unavailable')),
  error text check (char_length(error) between 1 and 60),
  files_per_area integer not null check (files_per_area between 1 and 1000),
  with_covered boolean not null default false,
  with_tests boolean not null default false,
  repository_ids uuid[] check (cardinality(repository_ids) between 1 and 200),
  repositories jsonb not null default '[]'::jsonb check (jsonb_typeof(repositories) = 'array' and octet_length(repositories::text) <= 8388608),
  budget_usd numeric(10, 2) check (budget_usd > 0),
  spent_usd numeric(12, 6) not null default 0 check (spent_usd >= 0),
  created_by uuid references users(id) on delete set null,
  started_by uuid references users(id) on delete set null,
  created_at timestamptz not null default now(),
  planned_at timestamptz,
  started_at timestamptz,
  ended_at timestamptz,
  updated_at timestamptz not null default now(),
  check ((pause is not null) = (state = 'paused')),
  check ((ended_at is not null) = (state in ('done', 'stopped', 'failed'))),
  unique (org_id, id),
  foreign key (org_id, project_id) references spec_projects (org_id, id) on delete cascade
);
create index recovery_runs_project_idx on recovery_runs (org_id, project_id, created_at desc, id desc);
create unique index recovery_runs_active_key on recovery_runs (org_id, project_id) where ended_at is null;
create index recovery_runs_created_by_idx on recovery_runs (created_by) where created_by is not null;
create index recovery_runs_started_by_idx on recovery_runs (started_by) where started_by is not null;
alter table recovery_runs enable row level security;
alter table recovery_runs force row level security;
create policy org_isolation on recovery_runs
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on recovery_runs as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on recovery_runs as permissive for select to nexgile_backup using (true);

create table recovery_areas (
  id uuid primary key,
  org_id uuid not null,
  project_id uuid not null,
  run_id uuid not null,
  position integer not null check (position >= 1),
  repository_id uuid,
  repository_name text not null check (char_length(repository_name) between 1 and 300),
  name text not null check (char_length(name) between 1 and 200),
  paths jsonb not null check (jsonb_typeof(paths) = 'array' and jsonb_array_length(paths) between 1 and 1000 and octet_length(paths::text) <= 4194304),
  files integer not null check (files >= 0),
  state text not null default 'waiting' check (state in ('waiting', 'running', 'done', 'failed', 'left_out')),
  reason text check (char_length(reason) between 1 and 500),
  commit_sha text check (commit_sha ~ '^[0-9a-f]{40}([0-9a-f]{24})?$'),
  cost_usd numeric(12, 6) not null default 0 check (cost_usd >= 0),
  tries integer not null default 0 check (tries >= 0),
  last_error text check (char_length(last_error) between 1 and 60),
  documents integer not null default 0 check (documents >= 0),
  changed_files integer check (changed_files >= 0),
  started_at timestamptz,
  finished_at timestamptz,
  version integer not null default 1 check (version >= 1),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (org_id, id),
  foreign key (org_id, project_id) references spec_projects (org_id, id) on delete cascade,
  foreign key (org_id, run_id) references recovery_runs (org_id, id) on delete cascade,
  foreign key (org_id, repository_id) references spec_project_repositories (org_id, id) on delete set null (repository_id)
);
create index recovery_areas_run_idx on recovery_areas (org_id, run_id, position);
create index recovery_areas_project_idx on recovery_areas (org_id, project_id);
create index recovery_areas_repository_idx on recovery_areas (org_id, repository_id) where repository_id is not null;
alter table recovery_areas enable row level security;
alter table recovery_areas force row level security;
create policy org_isolation on recovery_areas
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on recovery_areas as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on recovery_areas as permissive for select to nexgile_backup using (true);

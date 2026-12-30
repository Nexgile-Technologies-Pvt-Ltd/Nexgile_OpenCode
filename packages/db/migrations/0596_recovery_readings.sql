-- WHL-1 (#2244): a long run begins with one tree of the whole product (apps/platform-api/src/specs/recovery, docs/specs/recovery-runs.md, "The tree").
--
-- recovery_runs.way: `areas`, the code cut by folder, as every run until now; `tree`: helpers read the code and the documents first, one agent makes a
-- tree of features of what they found, and the work is cut along it. state `reading`: that is going on. read_at: when it was over; a run that is
-- paused before goes on reading.
--
-- recovery_readings: the pieces of that reading in their order. kind: `code` (some files of a repository at commit_sha), `documents`, `tree` (one agent
-- puts together what the others found), `repair` (it is asked once more about names, findings without a place, and features that hold several things) and
-- `compare` (the documents of some features are held against their code). part: the files, the pieces of documents or the features it is about. state: `waiting`, `running` (agent_job_id works on it), `done`, `failed`: nobody could read it, and its files go where the files
-- beside them go. tries: answers that could not be used. max_cost_usd: what its job may cost, until that ended and its cost was counted. cost_usd: of all its jobs; ended_at: when the last one ended. answer: what it found, with paths and
-- names of documents, never a line of them. So a run that is stopped at any moment goes on where it was.
--
-- recovery_areas.branch: what a branch of the tree writes: its features, the ones beside it that its pages link to, and its places in other repositories.
--
-- Tenant convention: org_id, row-level security enabled and forced, the org_isolation, platform_roles, backup_read and area_limit policies, indexes
-- starting with org_id. Everything goes with the run and the project. Expand only: the release before this one never sees a run of the new way, since the
-- switch specs.full_depth is off.
alter table recovery_runs add column way text not null default 'areas' check (way in ('areas', 'tree'));
alter table recovery_runs add column read_at timestamptz;
alter table recovery_runs drop constraint recovery_runs_state_check;
alter table recovery_runs add constraint recovery_runs_state_check
  check (state in ('planning', 'reading', 'planned', 'running', 'paused', 'done', 'stopped', 'failed')) not valid;
alter table recovery_runs validate constraint recovery_runs_state_check;

alter table recovery_areas add column branch jsonb check (jsonb_typeof(branch) = 'object' and octet_length(branch::text) <= 4194304);
-- a branch whose features are only planned has no place in the code
alter table recovery_areas drop constraint recovery_areas_paths_check;
alter table recovery_areas add constraint recovery_areas_paths_check
  check (jsonb_typeof(paths) = 'array' and jsonb_array_length(paths) between (case when branch is null then 1 else 0 end) and 1000 and octet_length(paths::text) <= 4194304) not valid;
alter table recovery_areas validate constraint recovery_areas_paths_check;

create table recovery_readings (
  id uuid primary key,
  org_id uuid not null,
  project_id uuid not null,
  run_id uuid not null,
  position integer not null check (position >= 1),
  kind text not null check (kind in ('code', 'documents', 'tree', 'repair', 'compare')),
  repository_id uuid,
  commit_sha text check (commit_sha ~ '^[0-9a-f]{40}([0-9a-f]{24})?$'),
  part jsonb not null default '{}'::jsonb check (jsonb_typeof(part) = 'object' and octet_length(part::text) <= 33554432),
  state text not null default 'waiting' check (state in ('waiting', 'running', 'done', 'failed')),
  tries integer not null default 0 check (tries >= 0),
  agent_job_id uuid references agent_jobs (id) on delete set null,
  max_cost_usd numeric(12, 6) check (max_cost_usd > 0),
  cost_usd numeric(14, 6) not null default 0 check (cost_usd >= 0),
  answer jsonb check (octet_length(answer::text) <= 16777216),
  error text check (char_length(error) between 1 and 80),
  created_at timestamptz not null default now(),
  started_at timestamptz,
  ended_at timestamptz,
  check (state <> 'running' or max_cost_usd is not null),
  check ((answer is not null) = (state = 'done')),
  unique (org_id, id),
  unique (org_id, run_id, position),
  foreign key (org_id, project_id) references spec_projects (org_id, id) on delete cascade,
  foreign key (org_id, run_id) references recovery_runs (org_id, id) on delete cascade
);
create unique index recovery_readings_agent_job_key on recovery_readings (agent_job_id) where agent_job_id is not null;
create index recovery_readings_project_idx on recovery_readings (org_id, project_id);
-- What the long runs of the organisation cost in a day (recovery/work-store.ts).
create index recovery_readings_day_idx on recovery_readings (org_id, ended_at);
alter table recovery_readings enable row level security;
alter table recovery_readings force row level security;
create policy org_isolation on recovery_readings
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on recovery_readings as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on recovery_readings as permissive for select to nexgile_backup using (true);
create policy area_limit on recovery_readings as restrictive for select to nexgile_app using ((select public.area_open())
  or project_id <> all ((select array(select public.area_projects()))::uuid[]));

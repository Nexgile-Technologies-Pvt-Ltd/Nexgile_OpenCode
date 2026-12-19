-- TST-3: test runs of a spec project (apps/platform-api/src/testing, docs/specs/tests.md). A run records what happened
-- when the team checked a set of Active test cases for one release: one execution per case, each with a tester, a
-- result and evidence (SPC-17's `spec_attachments`, target `test_execution`, made by TST-3.2).
--
-- test_runs: a name (1 to 200 characters), an optional environment ("staging, build 2.4.1", at most 200), status draft
-- (made, not started), in_progress (started, or a first result recorded) or completed (ended by its owner or a project
-- admin: results are locked). `owner_id` is who may end it, assign testers and record on anyone's execution besides
-- the project's admins; it becomes null when the person is deleted. `version` is what a change of its details names
-- (409 `version_conflict` otherwise). `deleted_at`: deleted by a project admin; the run leaves every list, and its
-- executions' evidence goes with the retention sweep.
--
-- test_executions: one per case of a run (unique run and case), at most 500 a run (TEST_LIMITS.executionsPerRun). The
-- case's number, title, preconditions and steps are copied when the execution is made, with the case's `version`
-- then, so a later edit of the case never changes what this run checked (the page says "The case changed since").
-- result untested (new, or reset), pass, fail, blocked, skipped or invalid; a comment (Markdown, at most 10,000
-- characters) is required for every result but pass and untested (the handler checks it: 422 `comment_required`).
-- started_at: the first result; finished_at: the last result (both null while untested). recorded_by and
-- recorded_source: who recorded the result and how (person, agent, mcp or api).
--
-- test_execution_events: the history of an execution (one row per field a change touched: result, comment as its
-- length, tester), like test_case_events.
--
-- People: owner_id, created_by, completed_by, tester_id, recorded_by and actor_user_id become null when the person is
-- deleted (OPS-07 keeps the runs with the organisation). A case's executions stay when the case is deleted (soft): the
-- copy is what the run checked. Tenant convention: org_id, row-level security enabled and forced, the org_isolation,
-- platform_roles and backup_read policies, indexes starting with org_id. Everything goes with its organisation and
-- project.

create table test_runs (
  id uuid primary key,
  org_id uuid not null references organizations(id) on delete cascade,
  project_id uuid not null,
  name text not null check (char_length(name) between 1 and 200),
  environment text not null default '' check (char_length(environment) <= 200),
  status text not null default 'draft' check (status in ('draft', 'in_progress', 'completed')),
  owner_id uuid references users(id) on delete set null,
  version integer not null default 1 check (version >= 1),
  created_by uuid references users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  started_at timestamptz,
  completed_at timestamptz,
  completed_by uuid references users(id) on delete set null,
  deleted_at timestamptz,
  check ((status = 'completed') = (completed_at is not null)),
  check (status = 'draft' or started_at is not null),
  unique (org_id, id),
  foreign key (org_id, project_id) references spec_projects (org_id, id) on delete cascade
);
-- The list (live runs, newest first) and its status and owner filters.
create index test_runs_project_idx on test_runs (org_id, project_id, created_at desc, id) where deleted_at is null;
create index test_runs_owner_idx on test_runs (org_id, owner_id) where owner_id is not null;
alter table test_runs enable row level security;
alter table test_runs force row level security;
create policy org_isolation on test_runs
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on test_runs as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on test_runs as permissive for select to nexgile_backup using (true);

create table test_executions (
  id uuid primary key,
  org_id uuid not null,
  project_id uuid not null,
  run_id uuid not null,
  case_id uuid not null,
  case_number integer not null check (case_number >= 1),
  case_version integer not null check (case_version >= 1),
  case_title text not null check (char_length(case_title) between 1 and 300),
  case_preconditions text not null default '' check (char_length(case_preconditions) <= 20000),
  case_steps jsonb not null check (jsonb_typeof(case_steps) = 'array' and jsonb_array_length(case_steps) between 1 and 50 and octet_length(case_steps::text) <= 1048576),
  tester_id uuid references users(id) on delete set null,
  result text not null default 'untested' check (result in ('untested', 'pass', 'fail', 'blocked', 'skipped', 'invalid')),
  comment text not null default '' check (char_length(comment) <= 10000),
  started_at timestamptz,
  finished_at timestamptz,
  recorded_by uuid references users(id) on delete set null,
  recorded_source text check (recorded_source in ('person', 'agent', 'mcp', 'api')),
  version integer not null default 1 check (version >= 1),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check ((result = 'untested') = (finished_at is null)),
  unique (org_id, id),
  unique (org_id, run_id, case_id),
  foreign key (org_id, project_id) references spec_projects (org_id, id) on delete cascade,
  foreign key (org_id, run_id) references test_runs (org_id, id) on delete cascade,
  foreign key (org_id, case_id) references test_cases (org_id, id) on delete cascade
);
-- A run's executions by case number, and its result and tester filters (and counts).
create index test_executions_run_idx on test_executions (org_id, run_id, case_number);
create index test_executions_run_result_idx on test_executions (org_id, run_id, result);
-- A person's executions (the tester filter, the next untested one, what goes when they leave).
create index test_executions_tester_idx on test_executions (org_id, tester_id, run_id) where tester_id is not null;
-- A case's executions in every run (the case page's execution history).
create index test_executions_case_idx on test_executions (org_id, case_id, created_at desc);
alter table test_executions enable row level security;
alter table test_executions force row level security;
create policy org_isolation on test_executions
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on test_executions as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on test_executions as permissive for select to nexgile_backup using (true);

create table test_execution_events (
  id uuid primary key,
  org_id uuid not null,
  project_id uuid not null,
  run_id uuid not null,
  execution_id uuid not null,
  actor_user_id uuid references users(id) on delete set null,
  source text not null check (source in ('person', 'agent', 'automation', 'mcp', 'api', 'system')),
  source_ref text check (char_length(source_ref) between 1 and 300),
  field text not null check (field ~ '^[a-z][a-zA-Z_]{0,39}$'),
  old jsonb check (old is null or pg_column_size(old) <= 4096),
  new jsonb check (new is null or pg_column_size(new) <= 4096),
  at timestamptz not null default now(),
  foreign key (org_id, project_id) references spec_projects (org_id, id) on delete cascade,
  foreign key (org_id, execution_id) references test_executions (org_id, id) on delete cascade
);
create index test_execution_events_execution_idx on test_execution_events (org_id, execution_id, at, id);
alter table test_execution_events enable row level security;
alter table test_execution_events force row level security;
create policy org_isolation on test_execution_events
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on test_execution_events as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on test_execution_events as permissive for select to nexgile_backup using (true);

-- SPC-17's attachments take an execution as their target (evidence; no document, like a work item's). TST-3.2 adds the
-- code that uploads them; a reset to untested deletes them in its own transaction (TST-3.1).
alter table spec_attachments drop constraint spec_attachments_target_type_check;
alter table spec_attachments add constraint spec_attachments_target_type_check check (target_type in ('document', 'comment', 'work_item', 'test_case', 'test_execution'));
alter table spec_attachments drop constraint spec_attachments_check;
alter table spec_attachments add constraint spec_attachments_check check ((target_type in ('work_item', 'test_case', 'test_execution')) = (document_id is null));

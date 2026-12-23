-- RUL-9 (#1005): all old specs of a folder or a connected source compared with today's documents, over several runs
-- (apps/platform-api/src/specs/old-specs, docs/specs/old-specs.md).
--
-- old_spec_plans: the plan for one folder (with the folders in it) or one connected source of a project's knowledge files:
-- `draft` (its files are sorted, nothing was spent), `running`, `paused` (pause: why), `stopped` (by a person), `done`.
-- name: what the folder or the source was called. error: the code behind a pause. budget_usd: what its runs may cost in
-- all; spent_usd: what they cost. runs: how many there were; failures: how many of the last ones failed one after another.
-- too_many: files past the limit of a plan. agent_job_id: the run at work. looked_at: when its files were sorted last.
--
-- old_spec_files: each old file of a plan. state: `waiting`, `comparing`, `done`, `failed`, or `left_out` with a reason
-- (`label`: SRC-15, its label keeps it from the agent).
-- copy_of: the file it is a near-copy of (REG-2), of which only the paragraphs are compared that the other one does not have.
-- version: the version that was compared; one with another version by now waits again. characters: how long its text is; read_to: how much of
-- a long one was compared so far. covered: whether today's documents speak of what it says. unproven: statements the agent named
-- without words of the file. run, cost_usd: the run that compared it, and its part of the cost.
--
-- old_spec_findings: what a file says that today's documents say otherwise (`differs`) or not at all (`only_old`), in its own
-- words. The findings of near-copies with the same words share same_id. A difference has the passage of today's document (or the
-- rule of a feature) and the open point made of it; point_state says whether it is made. Of what only the old file
-- says, code_state says whether the agent found it in the code, with the lines.
--
-- open_point_events: a point can get one more source that says otherwise (`side`).
--
-- Tenant convention: org_id, row-level security enabled and forced, the org_isolation, platform_roles, backup_read and
-- area_limit policies, indexes starting with org_id. Everything goes with the project; what names a file goes with the file.
-- Expand only.
create table old_spec_plans (
  id uuid primary key,
  org_id uuid not null,
  project_id uuid not null,
  folder_id uuid,
  source_id uuid,
  name text not null check (char_length(name) between 1 and 400),
  state text not null default 'draft' check (state in ('draft', 'running', 'paused', 'stopped', 'done')),
  pause text check (pause in ('budget', 'daily_limit', 'points', 'failures', 'agent_unavailable')),
  error text check (char_length(error) between 1 and 80),
  budget_usd numeric(12, 2) check (budget_usd > 0),
  spent_usd numeric(14, 6) not null default 0 check (spent_usd >= 0),
  runs integer not null default 0 check (runs >= 0),
  failures integer not null default 0 check (failures >= 0),
  too_many integer not null default 0 check (too_many >= 0),
  agent_job_id uuid references agent_jobs (id) on delete set null,
  created_by uuid references users (id) on delete set null,
  started_by uuid references users (id) on delete set null,
  created_at timestamptz not null default now(),
  looked_at timestamptz not null default now(),
  started_at timestamptz,
  ended_at timestamptz,
  updated_at timestamptz not null default now(),
  check ((pause is not null) = (state = 'paused')),
  check ((ended_at is not null) = (state = 'done')),
  check (state = 'draft' or budget_usd is not null),
  check (folder_id is null or source_id is null),
  unique (org_id, id),
  foreign key (org_id, project_id) references spec_projects (org_id, id) on delete cascade,
  foreign key (org_id, folder_id) references knowledge_folders (org_id, id) on delete set null (folder_id),
  foreign key (org_id, source_id) references knowledge_sources (org_id, id) on delete set null (source_id)
);
create unique index old_spec_plans_folder_key on old_spec_plans (org_id, project_id, folder_id) where folder_id is not null;
create unique index old_spec_plans_source_key on old_spec_plans (org_id, project_id, source_id) where source_id is not null;
create index old_spec_plans_project_idx on old_spec_plans (org_id, project_id, created_at desc, id desc);
create index old_spec_plans_folder_idx on old_spec_plans (org_id, folder_id) where folder_id is not null;
create index old_spec_plans_source_idx on old_spec_plans (org_id, source_id) where source_id is not null;
create index old_spec_plans_agent_job_idx on old_spec_plans (agent_job_id) where agent_job_id is not null;
create index old_spec_plans_created_by_idx on old_spec_plans (created_by) where created_by is not null;
create index old_spec_plans_started_by_idx on old_spec_plans (started_by) where started_by is not null;
alter table old_spec_plans enable row level security;
alter table old_spec_plans force row level security;
create policy org_isolation on old_spec_plans
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on old_spec_plans as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on old_spec_plans as permissive for select to nexgile_backup using (true);
create policy area_limit on old_spec_plans as restrictive for select to nexgile_app using ((select public.area_open())
  or project_id <> all ((select array(select public.area_projects()))::uuid[]));

create table old_spec_files (
  id uuid primary key,
  org_id uuid not null,
  project_id uuid not null,
  plan_id uuid not null,
  file_id uuid not null,
  position integer not null check (position >= 1),
  state text not null default 'waiting' check (state in ('waiting', 'comparing', 'done', 'failed', 'left_out')),
  reason text check (reason in ('empty', 'unreadable', 'not_ready', 'label')),
  copy_of uuid,
  version integer check (version >= 1),
  read_to integer not null default 0 check (read_to >= 0),
  characters integer not null default 0 check (characters >= 0),
  covered boolean,
  unproven integer not null default 0 check (unproven >= 0),
  tries smallint not null default 0 check (tries >= 0),
  error text check (char_length(error) between 1 and 80),
  run integer check (run >= 1),
  cost_usd numeric(14, 6) not null default 0 check (cost_usd >= 0),
  compared_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check ((reason is not null) = (state = 'left_out')),
  check (state <> 'done' or version is not null),
  check (copy_of is null or copy_of <> file_id),
  unique (org_id, id),
  unique (org_id, plan_id, file_id),
  foreign key (org_id, project_id) references spec_projects (org_id, id) on delete cascade,
  foreign key (org_id, plan_id) references old_spec_plans (org_id, id) on delete cascade,
  foreign key (org_id, file_id) references knowledge_files (org_id, id) on delete cascade,
  foreign key (org_id, copy_of) references knowledge_files (org_id, id) on delete set null (copy_of)
);
create index old_spec_files_file_idx on old_spec_files (org_id, file_id);
create index old_spec_files_copy_idx on old_spec_files (org_id, copy_of) where copy_of is not null;
create index old_spec_files_project_idx on old_spec_files (org_id, project_id);
alter table old_spec_files enable row level security;
alter table old_spec_files force row level security;
create policy org_isolation on old_spec_files
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on old_spec_files as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on old_spec_files as permissive for select to nexgile_backup using (true);
create policy area_limit on old_spec_files as restrictive for select to nexgile_app using ((select public.area_open())
  or project_id <> all ((select array(select public.area_projects()))::uuid[]));

create table old_spec_findings (
  id uuid primary key,
  org_id uuid not null,
  project_id uuid not null,
  plan_id uuid not null,
  plan_file_id uuid not null,
  same_id uuid not null,
  kind text not null check (kind in ('differs', 'only_old')),
  title text check (char_length(title) between 1 and 300),
  quote text not null check (char_length(quote) between 1 and 1000),
  heading_path text[] not null default '{}'::text[] check (octet_length(heading_path::text) <= 32768),
  document_id uuid,
  rule_id uuid,
  document_quote text check (char_length(document_quote) between 1 and 1000),
  document_heading text check (char_length(document_heading) between 1 and 300),
  point_id uuid,
  point_state text check (point_state in ('waiting', 'made', 'refused')),
  point_error text check (char_length(point_error) between 1 and 80),
  code_state text check (code_state in ('found', 'not_found', 'not_looked')),
  code jsonb not null default '[]'::jsonb check (jsonb_typeof(code) = 'array' and octet_length(code::text) <= 32768),
  agent_job_id uuid references agent_jobs (id) on delete set null,
  created_at timestamptz not null default now(),
  check ((point_state is not null) = (kind = 'differs')),
  check ((code_state is not null) = (kind = 'only_old')),
  unique (org_id, id),
  foreign key (org_id, project_id) references spec_projects (org_id, id) on delete cascade,
  foreign key (org_id, plan_id) references old_spec_plans (org_id, id) on delete cascade,
  foreign key (org_id, plan_file_id) references old_spec_files (org_id, id) on delete cascade,
  foreign key (org_id, document_id) references spec_documents (org_id, id) on delete set null (document_id),
  foreign key (org_id, rule_id) references feature_rules (org_id, id) on delete set null (rule_id),
  foreign key (org_id, point_id) references open_points (org_id, id) on delete set null (point_id)
);
create index old_spec_findings_plan_idx on old_spec_findings (org_id, plan_id, kind, id);
create index old_spec_findings_file_idx on old_spec_findings (org_id, plan_file_id);
create index old_spec_findings_same_idx on old_spec_findings (org_id, same_id);
create index old_spec_findings_project_idx on old_spec_findings (org_id, project_id);
create index old_spec_findings_document_idx on old_spec_findings (org_id, document_id) where document_id is not null;
create index old_spec_findings_rule_idx on old_spec_findings (org_id, rule_id) where rule_id is not null;
create index old_spec_findings_point_idx on old_spec_findings (org_id, point_id) where point_id is not null;
create index old_spec_findings_agent_job_idx on old_spec_findings (agent_job_id) where agent_job_id is not null;
alter table old_spec_findings enable row level security;
alter table old_spec_findings force row level security;
create policy org_isolation on old_spec_findings
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on old_spec_findings as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on old_spec_findings as permissive for select to nexgile_backup using (true);
create policy area_limit on old_spec_findings as restrictive for select to nexgile_app using ((select public.area_open())
  or project_id <> all ((select array(select public.area_projects()))::uuid[]));

alter table open_point_events drop constraint open_point_events_event_check;
alter table open_point_events add constraint open_point_events_event_check
  check (event in ('created', 'accepted', 'edited', 'assigned', 'due', 'linked', 'unlinked', 'comment', 'decided', 'confirmed', 'wrong', 'dismissed', 'reopened', 'keep', 'fix', 'unknown', 'bug', 'wording', 'test', 'side')) not valid;
alter table open_point_events validate constraint open_point_events_event_check;

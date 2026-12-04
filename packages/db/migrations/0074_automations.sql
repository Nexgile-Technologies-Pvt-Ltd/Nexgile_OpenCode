-- SAG-04: cloud automations (apps/platform-api/src/automations). An automation belongs to one spec project and has one
-- trigger, one action, a run-as person and restrictions; each run is a row of automation_runs.
--
-- automations: trigger, action and restrictions are the shapes of packages/platform-client/src/automations.ts
-- (AutomationTrigger, AutomationAction, AutomationRestrictions), checked by the handler before they are stored. The
-- action's prompt, instruction and body template are customer content; a webhook's secret headers are references to
-- PLT-09 secrets (`{ secretRef }`), never the secret.
--   run_as_user_id: the member the automation acts as, who agreed to it (run_as_accepted_at). It becomes null only when
--   that person's account is deleted (OPS-07), and the deletion step pauses the automation first (`run_as_left`).
--   accepted_restrictions: the restrictions the run-as person agreed to, which runs use. A change that widens a risky
--   restriction leaves them as they were and asks the run-as person to press Take over again (pending_run_as_user_id);
--   a change that only narrows applies at once.
--   pending_run_as_user_id: set until that member presses Take over (a new run-as person, or the same person for wider
--   restrictions).
--   paused_reason: run_as_no_access, run_as_left or failing (five refusals in a row); null when not paused.
--   failure_streak: refusals in a row (quota_exceeded), reset by a run that starts.
--   next_run_at: when a schedule or once trigger fires next.
--
-- automation_runs: one row per run, also for a skipped one. trigger_summary holds ids and short codes of what fired it
-- (the activity id and verb, a delivery id and commit, the due time), never document text, a prompt or a URL.
-- effective_permissions: what the run was allowed (the run-as person's rights then, narrowed by the restrictions).
-- Kept 90 days (the daily `automations.retention` job).
--
-- automation_debounce: the document_edited trigger's quiet period, one row per automation and document.
--
-- organizations.automations_paused_at / automations_paused_by: Pause all automations (owners and admins).
--
-- People: created_by, updated_by, requested_by and automations_paused_by become null when the person is deleted.
-- Tenant convention: org_id, row-level security enabled and forced, the org_isolation and platform_roles policies,
-- indexes starting with org_id. Everything goes with its organisation and project.
create table automations (
  id uuid primary key,
  org_id uuid not null references organizations(id) on delete cascade,
  project_id uuid not null,
  name text not null check (char_length(name) between 1 and 120),
  enabled boolean not null default true,
  run_as_user_id uuid references users(id) on delete set null,
  run_as_accepted_at timestamptz not null,
  pending_run_as_user_id uuid references users(id) on delete set null,
  trigger jsonb not null check (jsonb_typeof(trigger) = 'object' and trigger->>'type' in ('schedule', 'once', 'code_push', 'document_created', 'document_edited', 'work_item_created', 'work_item_status', 'knowledge_file_added', 'feedback_created') and octet_length(trigger::text) <= 8192),
  action jsonb not null check (jsonb_typeof(action) = 'object' and action->>'type' in ('agent_job', 'cloud_task', 'webhook') and octet_length(action::text) <= 65536),
  restrictions jsonb not null check (jsonb_typeof(restrictions) = 'object' and octet_length(restrictions::text) <= 16384),
  accepted_restrictions jsonb not null check (jsonb_typeof(accepted_restrictions) = 'object' and octet_length(accepted_restrictions::text) <= 16384),
  paused_reason text check (paused_reason in ('run_as_no_access', 'run_as_left', 'failing')),
  failure_streak integer not null default 0 check (failure_streak >= 0),
  next_run_at timestamptz,
  created_by uuid references users(id) on delete set null,
  updated_by uuid references users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (run_as_user_id is not null or paused_reason is not null),
  unique (org_id, id),
  foreign key (org_id, project_id) references spec_projects (org_id, id) on delete cascade
);
-- A project's automations (the list, the trigger lookups by project).
create index automations_org_id_project_id_idx on automations (org_id, project_id, created_at);
-- The deletion step and the access check: automations a person runs or is asked to run.
create index automations_run_as_idx on automations (org_id, run_as_user_id);
create index automations_pending_run_as_idx on automations (org_id, pending_run_as_user_id) where pending_run_as_user_id is not null;
alter table automations enable row level security;
alter table automations force row level security;
create policy org_isolation on automations
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on automations as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);

create table automation_runs (
  id uuid primary key,
  org_id uuid not null references organizations(id) on delete cascade,
  automation_id uuid not null,
  trigger_summary jsonb not null check (jsonb_typeof(trigger_summary) = 'object' and octet_length(trigger_summary::text) <= 4096),
  chain_depth integer not null default 0 check (chain_depth >= 0),
  effective_permissions jsonb not null check (jsonb_typeof(effective_permissions) = 'object' and octet_length(effective_permissions::text) <= 16384),
  status text not null check (status in ('queued', 'running', 'succeeded', 'failed', 'skipped', 'canceled')),
  skipped_reason text check (char_length(skipped_reason) <= 64),
  agent_job_id uuid,
  thread_ref jsonb check (thread_ref is null or (jsonb_typeof(thread_ref) = 'object' and octet_length(thread_ref::text) <= 2048)),
  webhook_status integer,
  cost_usd numeric(10, 4),
  error_code text check (char_length(error_code) <= 64),
  -- The person who pressed Run now (null for a trigger).
  requested_by uuid references users(id) on delete set null,
  created_at timestamptz not null default now(),
  started_at timestamptz,
  finished_at timestamptz,
  check (status <> 'skipped' or skipped_reason is not null),
  unique (org_id, id),
  foreign key (org_id, automation_id) references automations (org_id, id) on delete cascade
);
-- An automation's run history, newest first, and its runs of the day (maxRunsPerDay).
create index automation_runs_org_id_automation_id_idx on automation_runs (org_id, automation_id, created_at desc, id desc);
-- The organisation's runs of the hour (AUTOMATION_ORG_RUNS_PER_HOUR) and the retention job.
create index automation_runs_org_id_created_at_idx on automation_runs (org_id, created_at);
-- Runs still going (the pause and the kill switch cancel them).
create index automation_runs_active_idx on automation_runs (org_id, status) where status in ('queued', 'running');
alter table automation_runs enable row level security;
alter table automation_runs force row level security;
create policy org_isolation on automation_runs
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on automation_runs as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);

create table automation_debounce (
  org_id uuid not null references organizations(id) on delete cascade,
  automation_id uuid not null,
  document_id uuid not null,
  last_edit_at timestamptz not null,
  last_run_at timestamptz,
  -- the deepest automation chain among the edits since the last run (the loop guard holds across the quiet period)
  chain_depth integer not null default 0 check (chain_depth >= 0),
  primary key (automation_id, document_id),
  foreign key (org_id, automation_id) references automations (org_id, id) on delete cascade,
  foreign key (org_id, document_id) references spec_documents (org_id, id) on delete cascade
);
create index automation_debounce_org_id_automation_id_idx on automation_debounce (org_id, automation_id);
alter table automation_debounce enable row level security;
alter table automation_debounce force row level security;
create policy org_isolation on automation_debounce
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on automation_debounce as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);

alter table organizations
  add column automations_paused_at timestamptz,
  add column automations_paused_by uuid references users(id) on delete set null;

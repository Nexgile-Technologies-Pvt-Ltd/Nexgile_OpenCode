-- HND-02: Run in cloud (apps/platform-api/src/handoff). One row per cloud run of a work item: a thread started in a
-- cloud workspace of the person who asked (or the person an automation runs as, SAG-04), working on one repository of
-- that workspace and opening a pull request titled `<KEY>: …`. The row keeps ids, the thread's state, its pull request
-- address, what it spent and error codes; `error_message` is the thread's summary or stop reason, masked
-- (`redactSecretsInText`) and cut to 2,000 characters. No brief, task or reply text is kept.
--
-- One run at a time per item: the partial unique index `work_item_runs_one_active` (statuses queued, starting, running
-- and needs_you). The organisation's limits (runs per person and hour, active runs, the day's budget with the budget of
-- every run not final reserved) are checked under `pg_advisory_xact_lock(hashtext('handoff:' || org_id))` in the
-- transaction that inserts the run.
--
-- Tenant convention: org_id, row-level security enabled and forced, the org_isolation and platform_roles policies,
-- indexes starting with org_id. Rows go with their item, project, workspace and organisation (foreign keys' cascade);
-- the person who asked is set to null when the person is deleted (OPS-07), shown as "Deleted user".

create table work_item_runs (
  id uuid primary key,
  org_id uuid not null references organizations(id) on delete cascade,
  project_id uuid not null,
  work_item_id uuid not null,
  workspace_id uuid not null references workspaces(id) on delete cascade,
  repository_id uuid not null,
  base_branch text check (length(base_branch) between 1 and 255),
  requested_by uuid references users(id) on delete set null,
  source text not null default 'person' check (source in ('person', 'automation')),
  -- SAG-04's automation run; no foreign key (its table comes later).
  automation_run_id uuid,
  budget_usd numeric(10, 2) not null check (budget_usd > 0),
  mode text not null default 'code' check (mode in ('code', 'chat')),
  -- A new runner project's "Threads open pull requests on GitHub".
  open_pull_request boolean not null default true,
  -- The keys of the items it waits for that were not done when a person started it anyway (`force`); the task says so.
  forced_waits text[] not null default '{}' check (cardinality(forced_waits) <= 1000),
  status text not null check (status in ('queued', 'starting', 'running', 'needs_you', 'finished', 'failed', 'stopped', 'refused')),
  status_sync text not null default 'on' check (status_sync in ('on', 'off')),
  thread_id text check (length(thread_id) between 1 and 200),
  runner_project_id text check (length(runner_project_id) between 1 and 200),
  branch text check (length(branch) between 1 and 300),
  pr_url text check (length(pr_url) between 1 and 2000),
  spent_usd numeric(10, 4) check (spent_usd >= 0),
  -- The thread's state (ThreadState) as the last `work_item_thread.changed` event said, and when; the key of the last
  -- change applied to the item (state, pull request address), so a repeated event changes nothing.
  thread_state text check (thread_state in ('working', 'queued', 'needs_you', 'finished', 'blocked', 'failed', 'stopped', 'resolved')),
  last_event_at timestamptz,
  sync_key text check (length(sync_key) <= 2100),
  error_code text check (error_code ~ '^[a-z][a-z0-9_]{0,39}$'),
  error_message text check (length(error_message) <= 2000),
  created_at timestamptz not null default now(),
  started_at timestamptz,
  finished_at timestamptz,
  updated_at timestamptz not null default now(),
  check ((status in ('finished', 'failed', 'stopped', 'refused')) = (finished_at is not null)),
  unique (org_id, id),
  foreign key (org_id, project_id) references spec_projects (org_id, id) on delete cascade,
  foreign key (org_id, work_item_id) references work_items (org_id, id) on delete cascade,
  foreign key (org_id, repository_id) references repositories (org_id, id) on delete cascade
);
-- One active run per item: a second request while one is not final answers 409 run_active.
create unique index work_item_runs_one_active on work_item_runs (work_item_id) where status in ('queued', 'starting', 'running', 'needs_you');
-- An item's runs, newest first (the run panel's history).
create index work_item_runs_org_id_work_item_id_created_at_idx on work_item_runs (org_id, work_item_id, created_at desc);
-- The per-person rate (runs a person started in the last hour).
create index work_item_runs_requester_idx on work_item_runs (org_id, requested_by, created_at) where source = 'person';
-- The day's budget: runs that finished, and runs not final yet (their budget is reserved); the active-run count.
create index work_item_runs_finished_idx on work_item_runs (org_id, finished_at) where finished_at is not null;
create index work_item_runs_active_idx on work_item_runs (org_id, status) where status in ('queued', 'starting', 'running', 'needs_you');
-- The workspace's runs (a runner event names a run of its own workspace only).
create index work_item_runs_workspace_idx on work_item_runs (org_id, workspace_id, created_at desc);
alter table work_item_runs enable row level security;
alter table work_item_runs force row level security;
create policy org_isolation on work_item_runs
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on work_item_runs as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);

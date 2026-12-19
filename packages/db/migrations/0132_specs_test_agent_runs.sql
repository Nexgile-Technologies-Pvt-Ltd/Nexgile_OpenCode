-- TST-4.2: Run with agent (apps/platform-api/src/testing/agent-run.ts, docs/specs/tests.md#running-cases-with-the-agent).
-- The platform runs a test run's executions one turn each, in order, in the project's agent workspace's browser; each
-- turn records its execution's result through the Specs MCP tool `record_test_result`, and its recording and final
-- screenshot become the execution's evidence.
--
-- test_agent_runs: one row per Run with agent. `execution_ids` the executions it takes, in the order it runs them (1 to
-- 100); `position` how many had their turn; `current_execution_id` the one whose turn runs now (null before the first
-- and after the last), `turn_started_at` when that turn began, `turn_evidence` the evidence files the turn named in
-- `record_test_result` (file names on the runner, such as `recording.webm`), `turn_recorded` whether the turn recorded
-- its result. status: queued (made), running, finished (every execution had its turn), stopped (Stop, the kill switch,
-- the run left In progress, the run's cost limit) or failed (the runner or the AI connection), with `error_code`.
-- `environment_url` is where the agent tests (its host was on the organisation's allow-list when it started),
-- `browser_environment` the environment of the project's `.nexgile/browser.json` whose test accounts the agent may use,
-- `notes` the person's setup notes for the agent (customer content: never logged or audited). `cost_usd` what the turns
-- cost, `max_cost_usd` the run's cap when it started. `started_by` the person the turns act for (their token, their
-- rights); `stopped_by` who pressed Stop. At most one queued or running agent run per project (the unique index).
--
-- oauth_tokens: a test agent turn's token knows its turn, as an Ask the agent turn's does (0087): the agent run and the
-- execution, so the Specs MCP server takes `record_test_result` (and `file_bug`) for that execution only. Additive: three
-- nullable columns, set together or not at all, never with a chat turn.
--
-- People: started_by and stopped_by become null when the person is deleted (OPS-07 keeps the rows with the organisation).
-- Tenant convention: org_id, row-level security enabled and forced, the org_isolation, platform_roles and backup_read
-- policies, indexes starting with org_id. Everything goes with its organisation, project and test run.

create table test_agent_runs (
  id uuid primary key,
  org_id uuid not null references organizations(id) on delete cascade,
  project_id uuid not null,
  run_id uuid not null,
  status text not null default 'queued' check (status in ('queued', 'running', 'finished', 'stopped', 'failed')),
  environment_url text not null check (char_length(environment_url) between 1 and 2048),
  browser_environment text check (browser_environment ~ '^[A-Za-z][A-Za-z0-9_-]{0,31}$'),
  notes text not null default '' check (char_length(notes) <= 4000),
  execution_ids uuid[] not null check (cardinality(execution_ids) between 1 and 100),
  position integer not null default 0 check (position >= 0 and position <= cardinality(execution_ids)),
  current_execution_id uuid,
  turn_started_at timestamptz,
  turn_evidence text[] not null default '{}' check (cardinality(turn_evidence) <= 6),
  turn_recorded boolean not null default false,
  cost_usd numeric(12, 6) not null default 0 check (cost_usd >= 0),
  max_cost_usd numeric(12, 2) not null check (max_cost_usd > 0),
  error_code text check (error_code in ('stopped', 'feature_disabled', 'run_not_in_progress', 'run_cost_limit', 'agent_not_ready', 'not_allowed', 'runner_unavailable', 'lost', 'turn_failed')),
  started_by uuid references users(id) on delete set null,
  stopped_by uuid references users(id) on delete set null,
  workspace_id uuid,
  created_at timestamptz not null default now(),
  started_at timestamptz,
  finished_at timestamptz,
  updated_at timestamptz not null default now(),
  check ((status in ('finished', 'stopped', 'failed')) = (finished_at is not null)),
  check (status in ('stopped', 'failed') or error_code is null),
  unique (org_id, id),
  foreign key (org_id, project_id) references spec_projects (org_id, id) on delete cascade,
  foreign key (org_id, run_id) references test_runs (org_id, id) on delete cascade
);
-- One agent run at a time per project (TST-4 step 5): a second start answers 409 agent_run_active.
create unique index test_agent_runs_active_idx on test_agent_runs (org_id, project_id) where status in ('queued', 'running');
-- A test run's agent runs, newest first (its page shows the latest).
create index test_agent_runs_run_idx on test_agent_runs (org_id, run_id, created_at desc);
alter table test_agent_runs enable row level security;
alter table test_agent_runs force row level security;
create policy org_isolation on test_agent_runs
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on test_agent_runs as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on test_agent_runs as permissive for select to nexgile_backup using (true);

alter table oauth_tokens
  add column test_agent_org_id uuid,
  add column test_agent_run_id uuid,
  add column test_agent_execution_id uuid,
  add constraint oauth_tokens_test_agent_check check (
    (test_agent_org_id is null and test_agent_run_id is null and test_agent_execution_id is null)
    or (test_agent_org_id is not null and test_agent_run_id is not null and test_agent_execution_id is not null and agent_chat_org_id is null)
  );

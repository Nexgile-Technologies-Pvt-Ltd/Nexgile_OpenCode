-- SAG-06: drift checks on pull requests (apps/platform-api/src/drift). When a pull request names work items of a
-- project connected to its repository, platform-api creates the GitHub check run "Nexgile drift check" on its head
-- commit, runs a `drift_check` agent job on the pull request's head (SAG-08's detached checkout with a diff base), and
-- completes the check run with a summary; proposed spec changes become SPC-04 suggestions a person accepts.
--
-- spec_projects gains the project's drift settings:
-- - drift_checks: 'off', or 'linked_prs' (the default): pull requests that name the project's work items.
-- - drift_conclusion_on_difference: the conclusion when the code and the spec differ, 'neutral' (default) or
--   'failure'. A check that could not run is always 'neutral'.
-- - drift_comment: one pull request comment with the summary, updated in place (off by default; never on a public
--   repository).
-- - drift_fork_prs: check pull requests from forks too (off by default: their content is anyone's).
-- - drift_settings_updated_by: the person drift jobs and suggestions are attributed to (the project's creator while
--   nobody changed the settings); set to null when the person is deleted (OPS-07).
--
-- drift_checks: one row per pull request head commit checked (unique by repository, number and commit). It holds ids,
-- states and counts only, never pull request text, file paths or evidence: the job's report is in agent_jobs.result
-- (cleared after 90 days). `check_run_id` is null until GitHub answered the create: each GitHub write is its own
-- `drift.github_write` job, which makes the check run show the row's state. A row whose writes failed for good is
-- `stale`: `stale_from` keeps the state GitHub should show (Retry writes it again) and `github_error` says why
-- (`github_access_lost`: 401, 403 or 404; `github_unavailable`: 5xx or no answer after 4 attempts). A re-run on GitHub
-- (`check_run.rerequested`) starts the same row again with a new check run. `reason` is the code the check run names
-- when it did not compare anything (`hourly_limit`, `turned_off`, `responsible_missing`, `feature_disabled`,
-- `cost_limit`, `could_not_run:<code>`). Tenant convention: org_id, row-level security enabled and forced, the
-- org_isolation and platform_roles policies, indexes starting with org_id. Rows go with their organisation, project
-- and repository.

alter table spec_projects add column drift_checks text not null default 'linked_prs' check (drift_checks in ('off', 'linked_prs'));
alter table spec_projects add column drift_conclusion_on_difference text not null default 'neutral' check (drift_conclusion_on_difference in ('neutral', 'failure'));
alter table spec_projects add column drift_comment boolean not null default false;
alter table spec_projects add column drift_fork_prs boolean not null default false;
alter table spec_projects add column drift_settings_updated_by uuid references users(id) on delete set null;

create table drift_checks (
  id uuid primary key,
  org_id uuid not null references organizations(id) on delete cascade,
  project_id uuid not null,
  repository_id uuid not null,
  pr_number integer not null check (pr_number >= 1),
  head_sha text not null check (head_sha ~ '^[0-9a-f]{40}([0-9a-f]{24})?$'),
  base_ref text not null check (length(base_ref) between 1 and 255),
  check_run_id bigint check (check_run_id >= 1),
  job_id uuid,
  status text not null check (status in ('queued', 'running', 'completed', 'canceled', 'skipped', 'stale')),
  stale_from text check (stale_from in ('queued', 'running', 'completed', 'canceled', 'skipped')),
  github_error text check (github_error in ('github_access_lost', 'github_unavailable')),
  conclusion text check (conclusion in ('success', 'neutral', 'failure', 'cancelled', 'skipped')),
  reason text check (length(reason) <= 80),
  -- The repository was public when the pull request event came: GitHub shows only the title, counts and link.
  repository_private boolean not null,
  -- `{ items, matches, partial, differs, notAddressed, specUpdates, unexpected, suggestions }`: numbers only.
  counts jsonb check (counts is null or (jsonb_typeof(counts) = 'object' and octet_length(counts::text) <= 2048)),
  -- The person the job and its suggestions are attributed to when it was queued.
  requested_by uuid references users(id) on delete set null,
  delivery_id text not null check (length(delivery_id) between 1 and 200),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  completed_at timestamptz,
  -- When GitHub first showed the completed state (the audit row `specs.drift.check_completed` and the metrics are
  -- written once, then); null again when a re-run starts the row over.
  reported_at timestamptz,
  check ((status = 'stale') = (stale_from is not null)),
  check ((coalesce(stale_from, status) in ('completed', 'canceled', 'skipped')) = (completed_at is not null)),
  unique (org_id, id),
  unique (org_id, repository_id, pr_number, head_sha),
  foreign key (org_id, project_id) references spec_projects (org_id, id) on delete cascade,
  foreign key (org_id, repository_id) references repositories (org_id, id) on delete cascade,
  foreign key (org_id, job_id) references agent_jobs (org_id, id) on delete set null (job_id)
);
-- The project's "Drift checks" list, newest first.
create index drift_checks_org_id_project_id_created_at_idx on drift_checks (org_id, project_id, created_at desc);
-- The hourly cap per repository, and the older heads of a pull request (cancelled by a newer one).
create index drift_checks_repository_idx on drift_checks (org_id, repository_id, created_at desc);
create index drift_checks_pull_request_idx on drift_checks (org_id, repository_id, pr_number);
-- The drift check of an agent job, when the job ends.
create index drift_checks_job_idx on drift_checks (org_id, job_id) where job_id is not null;
alter table drift_checks enable row level security;
alter table drift_checks force row level security;
create policy org_isolation on drift_checks
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on drift_checks as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);

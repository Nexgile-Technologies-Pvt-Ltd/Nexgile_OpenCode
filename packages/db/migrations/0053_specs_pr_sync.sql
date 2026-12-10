-- SPC-12: pull requests that follow work items (apps/platform-api/src/specs/github). The indexes on SPC-10's existing
-- `work_item_links` are built concurrently by the next file.
--
-- spec_projects.settings: the project's settings as a JSON object. `prSync` holds the pull request switches
-- (`moveItems`, `doneOnMerge`, `commentOnPr`); readers fill a missing key with its default, so a later setting needs no
-- migration.
--
-- spec_project_repositories.pr_rescanned_at: the last re-scan of the repository's pull requests (at most one per 10
-- minutes per repository); pr_backfilled_at: when the backfill after connecting it ran.
--
-- spec_github_deliveries: the GitHub deliveries the pull request subscriber has applied, so a delivery that PLT-05's
-- job queue hands it again after a partial run is skipped. Rows older than 7 days are deleted daily
-- (`specs.pr_sync.deliveries_cleanup`). The newest row of a project's repositories is the settings page's "last
-- delivery".
--
-- work_item_events.source_ref: what made a change of source `github`, the pull request as `<owner>/<repo>#<number>`.
--
-- work_item_links.ref (jsonb, no change here) gains `headRef`, `author`, `updatedAt` and `mergedAt` (GitHub's) and
-- `staleSince` (GitHub no longer returned the pull request, or the installation was suspended or removed).
alter table spec_projects
  add column settings jsonb not null default '{"prSync": {"moveItems": true, "doneOnMerge": true, "commentOnPr": false}}'
    check (jsonb_typeof(settings) = 'object' and pg_column_size(settings) <= 4096);

alter table spec_project_repositories
  add column pr_rescanned_at timestamptz,
  add column pr_backfilled_at timestamptz;

alter table work_item_events
  add column source_ref text check (length(source_ref) between 1 and 300);

create table spec_github_deliveries (
  -- GitHub's `X-GitHub-Delivery` (a GUID).
  delivery_id text primary key check (length(delivery_id) between 1 and 100),
  org_id uuid not null references organizations(id) on delete cascade,
  repository_id uuid not null,
  event text not null check (event ~ '^[a-z_]{1,40}$'),
  action text check (action ~ '^[a-z_]{1,40}$'),
  received_at timestamptz not null default now(),
  foreign key (org_id, repository_id) references repositories (org_id, id) on delete cascade
);
create index spec_github_deliveries_org_id_repository_idx on spec_github_deliveries (org_id, repository_id, received_at desc);
create index spec_github_deliveries_received_at_idx on spec_github_deliveries (received_at);
alter table spec_github_deliveries enable row level security;
alter table spec_github_deliveries force row level security;
create policy org_isolation on spec_github_deliveries
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on spec_github_deliveries as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);

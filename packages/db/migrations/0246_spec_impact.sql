-- IMP-1 (#1022): what a spec touches (apps/platform-api/src/specs/impact/, docs/specs/impact.md).
--
-- spec_impact_reports: one row for each time a person had a spec's impact looked at. names: what they added to start from
-- (a table, a column, a routine). When it is done: starts, groups (at most 200 entries of each, with the ids of the
-- projects they are in, so that a reader sees only what they may), counts and missing hold the report as it was then;
-- starts_key is a digest of the rules, features, files and names it started from, and design_sha256 the design's text, so
-- that a later change shows. wake: the agent's machine was woken for it. A project keeps the newest report of a spec that
-- is done, and the one that is under way.
--
-- spec_impact_repositories: a repository whose code graph was asked, at which commit, with the files of the report in it
-- (at most 5,000). A push to its default branch counts the commits and the files of the report that changed since;
-- is_rewritten: the branch no longer has the report's commit, or the host could not say all that changed.
--
-- Tenant convention: org_id, row-level security enabled and forced, the org_isolation, platform_roles and backup_read
-- policies, indexes starting with org_id. Rows go with the spec; a deleted person is set to null. Expand only.
create table spec_impact_reports (
  id uuid primary key,
  org_id uuid not null,
  project_id uuid not null,
  spec_id uuid not null,
  status text not null check (status in ('queued', 'waiting', 'done', 'failed')),
  asked_by uuid references users (id) on delete set null,
  asked_at timestamptz not null default now(),
  finished_at timestamptz,
  wake boolean not null default false,
  names jsonb not null default '[]' check (jsonb_typeof(names) = 'array'),
  starts jsonb,
  groups jsonb,
  counts jsonb,
  missing jsonb,
  starts_key text check (starts_key ~ '^[0-9a-f]{64}$'),
  design_sha256 text,
  unique (org_id, id),
  check ((status in ('done', 'failed')) = (finished_at is not null)),
  check (status <> 'done' or (starts is not null and groups is not null and counts is not null and missing is not null and starts_key is not null)),
  foreign key (org_id, project_id) references spec_projects (org_id, id) on delete cascade,
  foreign key (org_id, spec_id) references specs (org_id, id) on delete cascade
);
create index spec_impact_reports_spec_idx on spec_impact_reports (org_id, spec_id, asked_at desc);
create unique index spec_impact_reports_open_idx on spec_impact_reports (org_id, spec_id) where status in ('queued', 'waiting');
create index spec_impact_reports_project_idx on spec_impact_reports (org_id, project_id);
create index spec_impact_reports_asked_by_idx on spec_impact_reports (asked_by) where asked_by is not null;
alter table spec_impact_reports enable row level security;
alter table spec_impact_reports force row level security;
create policy org_isolation on spec_impact_reports
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on spec_impact_reports as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on spec_impact_reports as permissive for select to nexgile_backup using (true);

create table spec_impact_repositories (
  org_id uuid not null,
  report_id uuid not null,
  git_repository_id uuid not null,
  full_name text not null check (length(full_name) between 1 and 512),
  commit_sha text check (commit_sha ~ '^[0-9a-f]{40}([0-9a-f]{24})?$'),
  built_at timestamptz not null,
  files text[] not null default '{}' check (cardinality(files) <= 5000),
  commits integer not null default 0 check (commits >= 0),
  changed_files integer not null default 0 check (changed_files >= 0),
  is_rewritten boolean not null default false,
  primary key (org_id, report_id, git_repository_id),
  foreign key (org_id, report_id) references spec_impact_reports (org_id, id) on delete cascade,
  foreign key (org_id, git_repository_id) references repositories (org_id, id) on delete cascade
);
create index spec_impact_repositories_repository_idx on spec_impact_repositories (org_id, git_repository_id);
alter table spec_impact_repositories enable row level security;
alter table spec_impact_repositories force row level security;
create policy org_isolation on spec_impact_repositories
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on spec_impact_repositories as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on spec_impact_repositories as permissive for select to nexgile_backup using (true);

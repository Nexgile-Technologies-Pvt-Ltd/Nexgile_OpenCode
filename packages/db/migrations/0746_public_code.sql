-- SCN-7 (#2362): is new code copied from public code (apps/platform-api/src/security/public-code, docs/cloud/public-code-check.md).
--
-- public_code_settings: what an organisation wants. No row: the check is off. rules: what happens with which kind of licence (nothing, note, rewrite).
-- waits_for_check: a pull request waits while nobody can compare. allowed: projects whose code may be used. service_*: an outside service that is
-- asked too; service_key is encrypted with the organisation's key (label `public-code-service`); service_agreed_*: who said that fingerprints may go
-- there. service_problem: why it gave no answer last. version: which state a person saw.
--
-- public_code_checks: one check of the new lines of a branch, the record for the legal department. content_key: a hash of the fingerprints, the rules and the set: the same
-- question gives the same row. hits: file, lines, the project, its licence, and the first lines of the new code without keys and passwords. set_made: the day of the set that was
-- compared with, null when there was none; service: the host that was asked. The record outlives the workspace, not the repository. Tenant convention: org_id,
-- row-level security enabled and forced, the org_isolation, platform_roles, backup_read and guest_limit policies, indexes starting with org_id. Expand only.
create table public_code_settings (
  org_id uuid primary key references organizations (id) on delete cascade,
  is_on boolean not null default false,
  rules jsonb not null check (jsonb_typeof(rules) = 'object' and octet_length(rules::text) <= 1024),
  waits_for_check boolean not null default false,
  allowed jsonb not null default '[]' check (jsonb_typeof(allowed) = 'array' and octet_length(allowed::text) <= 131072),
  service_address text check (char_length(service_address) between 1 and 2048),
  service_key bytea,
  service_agreed_by uuid references users (id) on delete set null,
  service_agreed_at timestamptz,
  service_problem text check (service_problem in ('service_away', 'service_refused')),
  version integer not null default 1 check (version >= 1),
  changed_by uuid references users (id) on delete set null,
  changed_at timestamptz not null,
  check ((service_address is null) = (service_agreed_at is null)),
  check (service_address is not null or (service_key is null and service_problem is null))
);
create index public_code_settings_changed_by_idx on public_code_settings (changed_by) where changed_by is not null;
create index public_code_settings_agreed_by_idx on public_code_settings (service_agreed_by) where service_agreed_by is not null;
alter table public_code_settings enable row level security;
alter table public_code_settings force row level security;
create policy org_isolation on public_code_settings
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on public_code_settings as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on public_code_settings as permissive for select to nexgile_backup using (true);
create policy guest_limit on public_code_settings as restrictive for select to nexgile_app using ((select public.guest_open()));

create table public_code_checks (
  org_id uuid not null,
  id uuid not null,
  repository_id uuid not null,
  workspace_id uuid references workspaces (id) on delete set null,
  branch text not null check (char_length(branch) between 1 and 255),
  commit_sha text check (commit_sha ~ '^[0-9a-f]{40}([0-9a-f]{24})?$'),
  pr_number integer check (pr_number > 0),
  pr_url text check (char_length(pr_url) between 1 and 2048),
  content_key text not null check (content_key ~ '^[0-9a-f]{64}$'),
  state text not null check (state in ('checked', 'partly', 'not_checked')),
  whys jsonb not null default '[]' check (jsonb_typeof(whys) = 'array' and octet_length(whys::text) <= 1024),
  outcome text not null check (outcome in ('free', 'noted', 'rewrite', 'held')),
  hits jsonb not null default '[]' check (jsonb_typeof(hits) = 'array' and octet_length(hits::text) <= 1048576),
  lines integer not null check (lines >= 0),
  files integer not null check (files >= 0),
  set_made text check (char_length(set_made) between 1 and 40),
  service text check (char_length(service) between 1 and 300),
  created_at timestamptz not null,
  updated_at timestamptz not null,
  primary key (org_id, id),
  unique (org_id, repository_id, branch, content_key),
  foreign key (org_id, repository_id) references repositories (org_id, id) on delete cascade
);
create index public_code_checks_list_idx on public_code_checks (org_id, created_at desc, id desc);
create index public_code_checks_repository_idx on public_code_checks (org_id, repository_id, created_at desc, id desc);
create index public_code_checks_workspace_idx on public_code_checks (workspace_id) where workspace_id is not null;
create index public_code_checks_age_idx on public_code_checks (created_at);
alter table public_code_checks enable row level security;
alter table public_code_checks force row level security;
create policy org_isolation on public_code_checks
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on public_code_checks as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on public_code_checks as permissive for select to nexgile_backup using (true);
create policy guest_limit on public_code_checks as restrictive for select to nexgile_app using ((select public.guest_open()));

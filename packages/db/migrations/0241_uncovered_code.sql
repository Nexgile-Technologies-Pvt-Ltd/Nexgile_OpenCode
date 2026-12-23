-- RPO-8: code that came to the default branch of a connected repository and that no document of the project links
-- (apps/platform-api/src/specs/new-code, docs/specs/new-code.md).
--
-- uncovered_code: one row for each folder. repository_id: the project's connection. folder: from the repository's root,
-- '' for the root itself. files: the new files, by path, at most 1,000; more_files counts the others. first_commit: the
-- commit the branch was at when a look first saw the folder. left_out_*: somebody left the folder out, with a reason; the
-- row stays, so that the folder does not come back. alerted_at: when the project's admins were told how long it waits.
-- What a document links meanwhile is taken away when the rows are read, and from the rows at the next look.
--
-- spec_project_repositories.new_code_commit: the commit the last look was at; the next one compares with it. Null until
-- the first push after this migration.
--
-- spec_projects: whether the project's admins get the weekly summary, when the last one was sent, and after how many
-- files and days a folder without a document is worth a notice (both null: never).
--
-- Tenant convention: org_id, row-level security enabled and forced, the org_isolation, platform_roles and backup_read
-- policies, indexes starting with org_id. Expand only.
create table uncovered_code (
  id uuid primary key,
  org_id uuid not null references organizations(id) on delete cascade,
  project_id uuid not null,
  repository_id uuid not null,
  folder text not null check (length(folder) <= 4096),
  files text[] not null check (cardinality(files) <= 1000),
  more_files int not null default 0 check (more_files >= 0),
  first_commit text not null check (first_commit ~ '^([0-9a-f]{40}|[0-9a-f]{64})$'),
  first_seen_at timestamptz not null,
  last_added_at timestamptz not null,
  left_out_at timestamptz,
  left_out_by uuid references users(id) on delete set null,
  left_out_reason text check (char_length(left_out_reason) between 1 and 500),
  alerted_at timestamptz,
  check ((left_out_at is null) = (left_out_reason is null)),
  foreign key (org_id, project_id) references spec_projects (org_id, id) on delete cascade,
  foreign key (org_id, repository_id) references spec_project_repositories (org_id, id) on delete cascade
);
-- a path can be longer than an index entry
create unique index uncovered_code_folder_key on uncovered_code (org_id, repository_id, md5(folder));
create index uncovered_code_project_idx on uncovered_code (org_id, project_id);
create index uncovered_code_left_out_by_idx on uncovered_code (left_out_by) where left_out_by is not null;
alter table uncovered_code enable row level security;
alter table uncovered_code force row level security;
create policy org_isolation on uncovered_code
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on uncovered_code as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on uncovered_code as permissive for select to nexgile_backup using (true);

alter table spec_project_repositories add column new_code_commit text;
alter table spec_project_repositories add constraint spec_project_repositories_new_code_commit_check
  check (new_code_commit ~ '^([0-9a-f]{40}|[0-9a-f]{64})$') not valid;
alter table spec_project_repositories validate constraint spec_project_repositories_new_code_commit_check;

alter table spec_projects
  add column new_code_weekly boolean not null default true,
  add column new_code_summary_at timestamptz,
  add column new_code_alert_files int,
  add column new_code_alert_days int;
alter table spec_projects add constraint spec_projects_new_code_alert_check
  check ((new_code_alert_files is null) = (new_code_alert_days is null) and new_code_alert_files between 0 and 1000 and new_code_alert_days between 1 and 365) not valid;
alter table spec_projects validate constraint spec_projects_new_code_alert_check;

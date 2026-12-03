-- SPC-13: export of specs to a connected repository and import from it (apps/platform-api/src/specs/repo-sync).
--
-- spec_sync_states: per document and connected repository, the last text known to be equal on both sides (the
-- three-way merge's base), with the blob and commit it was seen at. An applied import sets it, and so does a merged
-- export pull request (PLT-05's `pull_request` webhook, for a branch this service made). An export compares the
-- repository's blob with `base_blob_sha` to tell whether someone changed the file since the last sync.
--
-- spec_exports: one export of a project's specs (and, when asked, its product and steering documents) to a branch and
-- pull request. `step` is the last step finished, so the `specs.repo_sync.export` job resumes from the next one after
-- a deploy. One export runs at a time per project and repository (the partial unique index); one left `running` for
-- 15 minutes is marked `failed` (`abandoned`) by the next request or the hourly sweep. `files` lists what was
-- committed: path, blob sha, document id and revision (never the text).
--
-- spec_imports: an import preview of a branch or commit and, once applied, what was applied. `plan` holds, per file,
-- its result (`new`, `unchanged`, `fast_forward`, `merged`, `tasks_status_only`, `conflict` or `refused` with a
-- reason); `applied` lists the paths applied so far, so a stopped apply continues.
--
-- Rows go with their project; a person who deletes their account is set to null.
create table spec_sync_states (
  org_id uuid not null,
  document_id uuid not null,
  repository_id uuid not null,
  path text not null check (length(path) between 1 and 400),
  base_markdown text not null check (octet_length(base_markdown) <= 524288),
  base_blob_sha text not null check (base_blob_sha ~ '^[0-9a-f]{40,64}$'),
  base_commit_sha text not null check (base_commit_sha ~ '^[0-9a-f]{40,64}$'),
  updated_at timestamptz not null default now(),
  primary key (org_id, document_id, repository_id),
  unique (org_id, repository_id, path),
  foreign key (org_id, document_id) references spec_documents (org_id, id) on delete cascade,
  foreign key (org_id, repository_id) references spec_project_repositories (org_id, id) on delete cascade
);
alter table spec_sync_states enable row level security;
alter table spec_sync_states force row level security;
create policy org_isolation on spec_sync_states
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on spec_sync_states as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);

create table spec_exports (
  id uuid primary key,
  org_id uuid not null,
  project_id uuid not null,
  repository_id uuid not null,
  spec_ids uuid[] not null default '{}' check (cardinality(spec_ids) <= 200),
  include_project_documents boolean not null default false,
  overwrite_repository_changes boolean not null default false,
  title text check (length(title) between 1 and 200),
  base_branch text not null check (length(base_branch) between 1 and 255),
  branch text check (length(branch) between 1 and 255),
  pr_number integer check (pr_number >= 1),
  pr_url text check (length(pr_url) between 1 and 500),
  commit_sha text check (commit_sha ~ '^[0-9a-f]{40,64}$'),
  -- the branch head the commit was made on (its parent), so a resumed job checks the same base
  parent_sha text check (parent_sha ~ '^[0-9a-f]{40,64}$'),
  -- true when the commit was added to the open export pull request's branch rather than a new one
  reused_branch boolean not null default false,
  status text not null default 'running' check (status in ('running', 'opened', 'updated', 'merged', 'closed', 'failed')),
  step text not null default 'queued' check (step in ('queued', 'versions', 'checked', 'committed', 'branch', 'pull_request')),
  files jsonb not null default '[]'::jsonb check (jsonb_typeof(files) = 'array' and pg_column_size(files) <= 1048576),
  findings jsonb not null default '[]'::jsonb check (jsonb_typeof(findings) = 'array' and pg_column_size(findings) <= 262144),
  error text check (length(error) between 1 and 100),
  error_details jsonb check (error_details is null or (jsonb_typeof(error_details) = 'object' and pg_column_size(error_details) <= 65536)),
  created_by uuid references users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  finished_at timestamptz,
  check ((status = 'running') = (finished_at is null)),
  unique (org_id, id),
  foreign key (org_id, project_id) references spec_projects (org_id, id) on delete cascade,
  foreign key (org_id, repository_id) references spec_project_repositories (org_id, id) on delete cascade
);
create unique index spec_exports_running_key on spec_exports (org_id, project_id, repository_id) where status = 'running';
create index spec_exports_project_idx on spec_exports (org_id, project_id, created_at desc, id desc);
create index spec_exports_branch_idx on spec_exports (org_id, repository_id, branch) where branch is not null;
alter table spec_exports enable row level security;
alter table spec_exports force row level security;
create policy org_isolation on spec_exports
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on spec_exports as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);

create table spec_imports (
  id uuid primary key,
  org_id uuid not null,
  project_id uuid not null,
  repository_id uuid not null,
  ref text not null check (length(ref) between 1 and 255),
  commit_sha text check (commit_sha ~ '^[0-9a-f]{40,64}$'),
  status text not null default 'previewed' check (status in ('previewed', 'applied', 'discarded', 'failed')),
  plan jsonb not null default '[]'::jsonb check (jsonb_typeof(plan) = 'array' and pg_column_size(plan) <= 8388608),
  applied text[] not null default '{}' check (cardinality(applied) <= 2000),
  error text check (length(error) between 1 and 100),
  created_by uuid references users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (org_id, id),
  foreign key (org_id, project_id) references spec_projects (org_id, id) on delete cascade,
  foreign key (org_id, repository_id) references spec_project_repositories (org_id, id) on delete cascade
);
create index spec_imports_project_idx on spec_imports (org_id, project_id, created_at desc, id desc);
alter table spec_imports enable row level security;
alter table spec_imports force row level security;
create policy org_isolation on spec_imports
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on spec_imports as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);

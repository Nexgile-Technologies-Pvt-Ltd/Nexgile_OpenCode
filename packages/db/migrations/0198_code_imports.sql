-- DBR-1.2 (#1008): code that comes as a file instead of from a Git host: today the export of a database's definitions
-- (scripts/db-export). apps/platform-api/src/specs/code-imports, docs/cloud/database-export.md.
--
-- An import is a repository of its project that the platform keeps itself: one commit for each upload, read only. So it is
-- a row of `repositories` like every other, under a `git_installations` row of the organisation, both with the new
-- provider `import`, and the code index, the code graph, links, evidence and coverage work with it as with any other.
-- Its Git objects are here, because no host has them. Expand only: the release before this one makes no such row.
alter table git_installations drop constraint if exists git_installations_provider_check;
alter table git_installations
  add constraint git_installations_provider_check check (provider in ('github', 'gitlab', 'generic', 'import')) not valid;
alter table repositories drop constraint if exists repositories_provider_check;
alter table repositories
  add constraint repositories_provider_check check (provider in ('github', 'gitlab', 'generic', 'import')) not valid;
alter table git_installations validate constraint git_installations_provider_check;
alter table repositories validate constraint repositories_provider_check;

-- One import: a project's, and only that project's (a repository of a Git host belongs to the organisation).
-- repository_id is null until its first version is ready, and name is the database's own once it was read.
create table code_imports (
  id uuid primary key,
  org_id uuid not null references organizations(id) on delete cascade,
  project_id uuid not null,
  kind text not null check (kind in ('database')),
  name text not null check (length(name) between 1 and 200),
  repository_id uuid,
  created_by uuid references users(id) on delete set null,
  created_at timestamptz not null,
  updated_at timestamptz not null,
  unique (org_id, id),
  foreign key (org_id, project_id) references spec_projects (org_id, id) on delete cascade,
  foreign key (org_id, repository_id) references repositories (org_id, id) on delete set null (repository_id)
);
create index code_imports_org_id_project_id_idx on code_imports (org_id, project_id, created_at, id);
create index code_imports_repository_idx on code_imports (org_id, repository_id) where repository_id is not null;

-- One upload. object_id is the uploaded file, which is deleted once it was read: it holds what was not masked yet.
-- facts: what the file says of itself (database, server, name, time, counts, what is missing, what is not readable).
-- masked: the files and lines where a value that looks like a secret was hidden; never the value.
-- changes: the files that came, changed and went since the version before.
-- routines: each routine's names, file and the signs of its text, for the comparison; never a text.
create table code_import_versions (
  id uuid primary key,
  org_id uuid not null,
  import_id uuid not null,
  number int not null check (number >= 1),
  state text not null check (state in ('uploading', 'processing', 'ready', 'failed')),
  failure text check (length(failure) between 1 and 60),
  object_id uuid,
  file_name text not null check (length(file_name) between 1 and 255),
  size_bytes bigint not null check (size_bytes >= 0),
  commit_sha text check (commit_sha ~ '^[0-9a-f]{40}$'),
  tree_sha text check (tree_sha ~ '^[0-9a-f]{40}$'),
  facts jsonb check (jsonb_typeof(facts) = 'object'),
  masked jsonb check (jsonb_typeof(masked) = 'object'),
  changes jsonb check (jsonb_typeof(changes) = 'object'),
  routines jsonb check (jsonb_typeof(routines) = 'array'),
  created_by uuid references users(id) on delete set null,
  created_at timestamptz not null,
  ready_at timestamptz,
  unique (org_id, id),
  unique (import_id, number),
  check ((state = 'ready') = (commit_sha is not null)),
  foreign key (org_id, import_id) references code_imports (org_id, id) on delete cascade
);
create index code_import_versions_org_id_import_id_idx on code_import_versions (org_id, import_id, number desc);

-- The Git objects of an import, each once: version is the first that has it, so that a runner which has version 3 gets
-- what came with 4 and later. data is the object's content as Git keeps it in a pack (zlib).
create table code_import_objects (
  org_id uuid not null,
  import_id uuid not null,
  sha text not null check (sha ~ '^[0-9a-f]{40}$'),
  type text not null check (type in ('commit', 'tree', 'blob')),
  version int not null check (version >= 1),
  size_bytes int not null check (size_bytes >= 0),
  data bytea not null,
  primary key (org_id, import_id, sha),
  foreign key (org_id, import_id) references code_imports (org_id, id) on delete cascade
);

-- The routines of the import against those of the project's other repositories: the last result and its state.
-- result: the lists and the repositories that were read, each with its commit; never a text.
create table code_import_comparisons (
  org_id uuid not null,
  import_id uuid not null,
  state text not null check (state in ('waiting', 'running', 'ready', 'failed')),
  error text check (length(error) between 1 and 60),
  version int check (version >= 1),
  result jsonb check (jsonb_typeof(result) = 'object'),
  asked_at timestamptz not null,
  finished_at timestamptz,
  primary key (org_id, import_id),
  foreign key (org_id, import_id) references code_imports (org_id, id) on delete cascade
);

-- The routines that a file of another repository defines (names, lines and signs of their texts, never a text), by the
-- file's blob, so that a comparison reads each file of a Git host once. rules: what the signs were made with.
create table code_import_files (
  org_id uuid not null,
  import_id uuid not null,
  repository_id uuid not null,
  blob_sha text not null check (length(blob_sha) between 1 and 64),
  rules text not null check (length(rules) between 1 and 64),
  routines jsonb not null check (jsonb_typeof(routines) = 'array'),
  primary key (org_id, import_id, repository_id, blob_sha),
  foreign key (org_id, import_id) references code_imports (org_id, id) on delete cascade,
  foreign key (org_id, repository_id) references repositories (org_id, id) on delete cascade
);
create index code_import_files_repository_idx on code_import_files (org_id, repository_id);

alter table code_imports enable row level security;
alter table code_imports force row level security;
create policy org_isolation on code_imports
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on code_imports as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on code_imports as permissive for select to nexgile_backup using (true);
alter table code_import_versions enable row level security;
alter table code_import_versions force row level security;
create policy org_isolation on code_import_versions
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on code_import_versions as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on code_import_versions as permissive for select to nexgile_backup using (true);
alter table code_import_objects enable row level security;
alter table code_import_objects force row level security;
create policy org_isolation on code_import_objects
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on code_import_objects as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on code_import_objects as permissive for select to nexgile_backup using (true);
alter table code_import_comparisons enable row level security;
alter table code_import_comparisons force row level security;
create policy org_isolation on code_import_comparisons
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on code_import_comparisons as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on code_import_comparisons as permissive for select to nexgile_backup using (true);
alter table code_import_files enable row level security;
alter table code_import_files force row level security;
create policy org_isolation on code_import_files
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on code_import_files as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on code_import_files as permissive for select to nexgile_backup using (true);

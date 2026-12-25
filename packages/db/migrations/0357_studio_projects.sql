-- STU-2 (#1403): Studio's projects (apps/platform-api/src/studio/projects, docs/agents/projects.md). A project holds one agent
-- package, a set of text files, and every version of it.
--
-- studio_projects: `version` is the newest one, with its number of files and their bytes. A save locks this row, so two saves of one
-- project never make the same number. `stored_bytes`: what the files of all versions take together. A deleted project stays for 30 days
-- and can be brought back; the daily `studio.projects.purge` job then deletes the row, and everything goes with it.
--
-- studio_versions: who made each version, when, with which sentence, and on which version it was based. No row is ever changed, except
-- that `created_by` becomes null when the person's account is deleted.
--
-- studio_files: each content of a file once, with the versions in which it stood: from `from_version` up to, but without, `to_version`
-- (null: it stands in the newest one). Version n is every row with from_version <= n and (to_version is null or to_version > n). A save
-- writes only what changed, and a content is never overwritten: a save only sets `to_version` of what it replaces.
--
-- Tenant convention: org_id, row-level security enabled and forced, the org_isolation, platform_roles and backup_read policies, indexes
-- starting with org_id.

create table studio_projects (
  id uuid primary key,
  org_id uuid not null references organizations(id) on delete cascade,
  title text not null check (length(title) between 1 and 200),
  description text not null default '' check (length(description) <= 2000),
  version integer not null check (version between 1 and 5000),
  file_count integer not null check (file_count between 0 and 2000),
  size_bytes integer not null check (size_bytes between 0 and 20971520),
  stored_bytes bigint not null check (stored_bytes >= 0),
  created_by uuid references users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  deleted_by uuid references users(id) on delete set null,
  unique (org_id, id)
);
create index studio_projects_org_id_updated_idx on studio_projects (org_id, updated_at desc);
-- The daily job that takes away what was deleted 30 days ago, across organisations.
create index studio_projects_deleted_idx on studio_projects (deleted_at) where deleted_at is not null;
alter table studio_projects enable row level security;
alter table studio_projects force row level security;
create policy org_isolation on studio_projects
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on studio_projects as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on studio_projects for select to nexgile_backup using (true);

create table studio_versions (
  org_id uuid not null references organizations(id) on delete cascade,
  project_id uuid not null,
  version integer not null check (version between 1 and 5000),
  made_by text not null check (made_by in ('person', 'assistant', 'git')),
  created_by uuid references users(id) on delete set null,
  created_at timestamptz not null default now(),
  message text not null default '' check (length(message) <= 500),
  -- The version the author had seen: null for the first one, and older than the one before when two changes were joined.
  based_on integer check (based_on < version),
  joined boolean not null default false,
  restored_from integer check (restored_from < version),
  file_count integer not null check (file_count between 0 and 2000),
  size_bytes integer not null check (size_bytes between 0 and 20971520),
  -- Files that this version added, changed or deleted.
  changed_count integer not null check (changed_count between 0 and 4000),
  primary key (org_id, project_id, version),
  foreign key (org_id, project_id) references studio_projects (org_id, id) on delete cascade
);
alter table studio_versions enable row level security;
alter table studio_versions force row level security;
create policy org_isolation on studio_versions
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on studio_versions as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on studio_versions for select to nexgile_backup using (true);

create table studio_files (
  org_id uuid not null references organizations(id) on delete cascade,
  project_id uuid not null,
  -- Compared byte by byte: the order of a package does not depend on a language.
  path text collate "C" not null check (length(path) between 1 and 255),
  from_version integer not null check (from_version between 1 and 5000),
  to_version integer check (to_version > from_version),
  content text not null check (octet_length(content) <= 1048576),
  sha256 text not null check (sha256 ~ '^[0-9a-f]{64}$'),
  size_bytes integer not null check (size_bytes between 0 and 1048576),
  primary key (org_id, project_id, path, from_version),
  foreign key (org_id, project_id) references studio_projects (org_id, id) on delete cascade
);
-- One content of a path stands in the newest version.
create unique index studio_files_newest_idx on studio_files (org_id, project_id, path) where to_version is null;
alter table studio_files enable row level security;
alter table studio_files force row level security;
create policy org_isolation on studio_files
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on studio_files as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on studio_files for select to nexgile_backup using (true);

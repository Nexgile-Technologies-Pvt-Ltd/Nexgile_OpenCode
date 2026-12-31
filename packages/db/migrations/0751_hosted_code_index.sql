-- WIS-1 (#2363): the code index of each connected repository on the platform (apps/platform-api/src/code-index/hosted, docs/cloud/code-index-on-the-platform.md),
-- so that a question about the code needs no workspace.
--
-- workspaces.kind `code_index`: the machine without people that reads the repositories of the organisation and makes the files. Nobody connects to it and no
-- agent works in it. It holds its repositories as those that are opened on demand, 200 at the most; it sleeps when there is nothing to do.
--
-- org_git_settings.code_index_scope: which repositories are indexed: all that are connected, or those that an administrator picked.
--
-- hosted_code_indexes: one row for a repository. choice: what an administrator said of this one (`in`, `out`); null: as the organisation's choice says. state: `waiting`,
-- `working`, `ready`, `failed` (there may still be files of an earlier commit), `off` (not wanted), `over_limit` (the plan has no room for it). doing and step: which file
-- is made, and where that is. wanted_*: the newest push that no build has begun with, and when the first one of them came. building_*: the same of the build at work.
-- ask: the number under which the machine knows the build; begun_at: since when; heard_at: when the machine last said something of it. upload_*: a file on its way into the storage. claim, claimed_until: which copy of the service has the row, and
-- until when nobody else takes it. due_at: when it is looked at next; null: never by itself. error: a code, never a text of the code or of Git. graph_error: the same of the graph,
-- without which words and names are found all the same.
--
-- hosted_code_files: the files of a repository, `index` (words, names, texts) and `graph` (who uses what). key_encrypted: the file's own key, under the organisation's key; the
-- file is sealed before it leaves the service. pushed_at: when the push came that the file is made of.
--
-- code_index_copies: the copies of the service that answer now, with the address at which the others reach them. No customer's data; a row lives a minute.
--
-- Tenant convention: org_id, row-level security enabled and forced, the org_isolation, platform_roles, backup_read and guest_limit policies. Everything goes with its
-- repository. Expand only.
alter table workspaces drop constraint workspaces_kind_check;
alter table workspaces add constraint workspaces_kind_check check (kind in ('interactive', 'specs_agent', 'studio_agent', 'review_agent', 'environment_build', 'thread', 'search_agent', 'code_index')) not valid;
alter table workspaces validate constraint workspaces_kind_check;

alter table org_git_settings add column code_index_scope text not null default 'all' check (code_index_scope in ('all', 'picked'));

create table hosted_code_indexes (
  org_id uuid not null,
  repository_id uuid not null,
  choice text check (choice in ('in', 'out')),
  state text not null default 'waiting' check (state in ('waiting', 'working', 'ready', 'failed', 'off', 'over_limit')),
  doing text check (doing in ('index', 'graph')),
  step text check (step in ('place', 'starting', 'cloning', 'indexing', 'writing', 'storing')),
  wanted_commit text check (wanted_commit ~ '^[0-9a-f]{40}([0-9a-f]{24})?$'),
  wanted_at timestamptz,
  building_commit text check (building_commit ~ '^[0-9a-f]{40}([0-9a-f]{24})?$'),
  building_at timestamptz,
  ask uuid,
  begun_at timestamptz,
  heard_at timestamptz,
  workspace_id uuid references workspaces (id) on delete set null,
  upload_id text check (char_length(upload_id) between 1 and 2000),
  upload_object_id uuid,
  due_at timestamptz,
  claim uuid,
  claimed_until timestamptz,
  tries smallint not null default 0 check (tries between 0 and 1000),
  error text check (error ~ '^[a-z][a-z_]{0,59}$'),
  graph_error text check (graph_error ~ '^[a-z][a-z_]{0,59}$'),
  changed_at timestamptz not null,
  primary key (org_id, repository_id),
  check ((claim is null) = (claimed_until is null)),
  check ((upload_id is null) = (upload_object_id is null)),
  foreign key (org_id, repository_id) references repositories (org_id, id) on delete cascade
);
create index hosted_code_indexes_due_idx on hosted_code_indexes (due_at) where due_at is not null;
create index hosted_code_indexes_workspace_idx on hosted_code_indexes (workspace_id) where workspace_id is not null;
alter table hosted_code_indexes enable row level security;
alter table hosted_code_indexes force row level security;
create policy org_isolation on hosted_code_indexes
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on hosted_code_indexes as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on hosted_code_indexes as permissive for select to nexgile_backup using (true);
create policy guest_limit on hosted_code_indexes as restrictive for select to nexgile_app using ((select public.guest_open()));

create table hosted_code_files (
  org_id uuid not null,
  repository_id uuid not null,
  kind text not null check (kind in ('index', 'graph')),
  object_id uuid references objects (id) on delete set null,
  key_encrypted bytea not null check (octet_length(key_encrypted) between 32 and 1024),
  commit_sha text not null check (commit_sha ~ '^[0-9a-f]{40}([0-9a-f]{24})?$'),
  version integer not null check (version >= 1),
  files integer not null check (files >= 0),
  files_total integer not null check (files_total >= 0),
  bytes bigint not null check (bytes > 0),
  pushed_at timestamptz,
  built_at timestamptz not null,
  primary key (org_id, repository_id, kind),
  foreign key (org_id, repository_id) references hosted_code_indexes (org_id, repository_id) on delete cascade
);
create index hosted_code_files_object_idx on hosted_code_files (object_id) where object_id is not null;
alter table hosted_code_files enable row level security;
alter table hosted_code_files force row level security;
create policy org_isolation on hosted_code_files
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on hosted_code_files as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on hosted_code_files as permissive for select to nexgile_backup using (true);
create policy guest_limit on hosted_code_files as restrictive for select to nexgile_app using ((select public.guest_open()));

create table code_index_copies (
  id uuid primary key,
  address text not null check (char_length(address) between 1 and 300),
  seen_at timestamptz not null
);
revoke all on code_index_copies from nexgile_app;

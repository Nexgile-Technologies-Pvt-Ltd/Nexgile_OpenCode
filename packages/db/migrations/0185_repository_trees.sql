-- RPO-2.1: the file lists of repositories whose host gives them in pages (GitLab: 100 entries a call, so 500 calls for
-- 50,000 files). specs/design-docs/tree-store.ts reads the list of a commit once, keeps what it read here, and goes on
-- from `next_page` after a rate limit or a restart; the link checks, the path search and the code coverage read it.
--
-- entries: how many files and folders were read. data: their modes, blob ids and paths, one gzip member for each save.
-- busy_until: until then one reader has the row, or the host asked not to be called. patches: how often the list was
-- made from an earlier commit's by a comparison since the whole tree was read.
-- The two newest lists of a repository are kept, and none once no project is connected to it.
create table repository_trees (
  org_id uuid not null references organizations(id) on delete cascade,
  repository_id uuid not null,
  commit_sha text not null check (commit_sha ~ '^[0-9a-f]{40}([0-9a-f]{24})?$'),
  state text not null default 'reading' check (state in ('reading', 'ready', 'failed')),
  entries int not null default 0 check (entries >= 0),
  truncated boolean not null default false,
  patches int not null default 0 check (patches >= 0),
  next_page text check (length(next_page) between 1 and 8192),
  data bytea not null default ''::bytea check (length(data) <= 33554432),
  error text check (length(error) between 1 and 100),
  busy_until timestamptz,
  created_at timestamptz not null,
  updated_at timestamptz not null,
  primary key (org_id, repository_id, commit_sha),
  foreign key (org_id, repository_id) references repositories (org_id, id) on delete cascade
);
alter table repository_trees enable row level security;
alter table repository_trees force row level security;
create policy org_isolation on repository_trees
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on repository_trees as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on repository_trees as permissive for select to nexgile_backup using (true);

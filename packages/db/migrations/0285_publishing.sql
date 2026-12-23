-- SRC-17 (#920): approved specs published as pages in Confluence or files in SharePoint (apps/platform-api/src/specs/publishing,
-- docs/specs/publishing.md).
--
-- publish_targets: one space of a Confluence, or one folder of a SharePoint, with the credential that may write there and
--   nowhere else. It is no knowledge_connections row: a connection only reads. config: the address, the app and the place, never
--   the credential, which is encrypted with the organisation's key, bound to the row. problem: why the last check failed, a
--   word; elsewhere: the other places the credential could write in, by name.
--
-- publish_projects: the target of a project. specs: `all`: each spec after each approval; `chosen`: those that an Admin
--   published by hand. time_zone: of the days on the pages.
--
-- spec_publications: one row for each spec that is or was published. wanted: published by hand (true) or taken out by hand
--   (false); null: as the project says. due_at: when the job publishes it next; null: nothing to do. lease_until: a run is at it.
--   state: `nothing` nothing of it is approved; `waiting`; `published`; `asks`: sources that only some people can read
--   (limited_sources), until somebody says yes to these (accepted_sources, a hash of which ones they were); `failed` (problem;
--   target_problem: a word of the target). remake: a page of ours that was deleted there is made again.
--
-- published_pages: each page or file that we made in a document system, by its id there; no other is ever changed. system: the
--   base address of the Confluence, or `sharepoint:` and the id of the library. document_id: null for the page of the spec.
--   external_version: the page's version as we wrote it; content_hash: of what it says, so that nothing is written twice; files:
--   the names of the pictures that are attached. version_id, revision, approved_at, approvals: what was published.
--   A row outlives its spec, project and target: a sync of the same place leaves these pages out, so that a spec never becomes
--   its own source.
--
-- Tenant convention: org_id, row-level security enabled and forced, the org_isolation, platform_roles and backup_read
-- policies, indexes starting with org_id. Expand only: four new tables.
create table publish_targets (
  id uuid primary key,
  org_id uuid not null references organizations (id) on delete cascade,
  kind text not null check (kind in ('confluence_cloud', 'confluence_datacenter', 'sharepoint')),
  name text not null check (char_length(name) between 1 and 100),
  config jsonb not null check (jsonb_typeof(config) = 'object'),
  credential_encrypted bytea not null,
  credential_expires_at timestamptz,
  problem text check (problem ~ '^[a-z][a-z0-9_]{0,59}$'),
  elsewhere jsonb not null default '[]'::jsonb check (jsonb_typeof(elsewhere) = 'array'),
  last_checked_at timestamptz not null,
  created_by uuid references users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (org_id, id)
);
create unique index publish_targets_name_key on publish_targets (org_id, lower(name));
create index publish_targets_created_by_idx on publish_targets (created_by) where created_by is not null;
alter table publish_targets enable row level security;
alter table publish_targets force row level security;
create policy org_isolation on publish_targets
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on publish_targets as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on publish_targets as permissive for select to nexgile_backup using (true);

create table publish_projects (
  project_id uuid primary key,
  org_id uuid not null,
  target_id uuid not null,
  specs text not null check (specs in ('all', 'chosen')),
  time_zone text not null check (char_length(time_zone) between 1 and 100),
  set_by uuid references users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (org_id, project_id) references spec_projects (org_id, id) on delete cascade,
  foreign key (org_id, target_id) references publish_targets (org_id, id) on delete cascade
);
create index publish_projects_project_idx on publish_projects (org_id, project_id);
create index publish_projects_target_idx on publish_projects (org_id, target_id);
create index publish_projects_set_by_idx on publish_projects (set_by) where set_by is not null;
alter table publish_projects enable row level security;
alter table publish_projects force row level security;
create policy org_isolation on publish_projects
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on publish_projects as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on publish_projects as permissive for select to nexgile_backup using (true);

create table spec_publications (
  spec_id uuid primary key,
  org_id uuid not null,
  project_id uuid not null,
  wanted boolean,
  state text not null default 'waiting' check (state in ('nothing', 'waiting', 'published', 'asks', 'failed')),
  problem text check (problem ~ '^[a-z][a-z0-9_]{0,59}$'),
  target_problem text check (target_problem ~ '^[a-z][a-z0-9_]{0,59}$'),
  limited_sources integer not null default 0 check (limited_sources >= 0),
  accepted_sources text check (accepted_sources ~ '^[0-9a-f]{64}$'),
  remake boolean not null default false,
  due_at timestamptz,
  lease_until timestamptz,
  failures integer not null default 0 check (failures >= 0),
  published_at timestamptz,
  updated_at timestamptz not null default now(),
  check ((state = 'failed') = (problem is not null)),
  foreign key (org_id, spec_id) references specs (org_id, id) on delete cascade,
  foreign key (org_id, project_id) references spec_projects (org_id, id) on delete cascade
);
create index spec_publications_spec_idx on spec_publications (org_id, spec_id);
create index spec_publications_project_idx on spec_publications (org_id, project_id, state);
create index spec_publications_due_idx on spec_publications (due_at) where due_at is not null;
alter table spec_publications enable row level security;
alter table spec_publications force row level security;
create policy org_isolation on spec_publications
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on spec_publications as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on spec_publications as permissive for select to nexgile_backup using (true);

create table published_pages (
  id uuid primary key,
  org_id uuid not null references organizations (id) on delete cascade,
  system text not null check (char_length(system) between 1 and 1100),
  external_id text not null check (char_length(external_id) between 1 and 300),
  target_id uuid,
  spec_id uuid,
  document_id uuid,
  title text not null check (char_length(title) between 1 and 255),
  url text check (char_length(url) between 1 and 2000),
  external_version text check (char_length(external_version) between 1 and 100),
  content_hash text check (content_hash ~ '^[0-9a-f]{64}$'),
  files text[] not null default '{}',
  version_id uuid,
  revision bigint check (revision >= 0),
  approved_at timestamptz,
  approvals integer not null default 0 check (approvals >= 0),
  newer_version boolean not null default false,
  published_at timestamptz,
  created_at timestamptz not null default now(),
  unique (org_id, system, external_id),
  foreign key (org_id, target_id) references publish_targets (org_id, id) on delete set null (target_id),
  foreign key (org_id, spec_id) references specs (org_id, id) on delete set null (spec_id),
  foreign key (org_id, document_id) references spec_documents (org_id, id) on delete set null (document_id)
);
create unique index published_pages_spec_key on published_pages (org_id, target_id, spec_id) where document_id is null and spec_id is not null and target_id is not null;
create unique index published_pages_document_key on published_pages (org_id, target_id, document_id) where document_id is not null and target_id is not null;
create index published_pages_spec_idx on published_pages (org_id, spec_id) where spec_id is not null;
create index published_pages_document_idx on published_pages (org_id, document_id) where document_id is not null;
alter table published_pages enable row level security;
alter table published_pages force row level security;
create policy org_isolation on published_pages
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on published_pages as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on published_pages as permissive for select to nexgile_backup using (true);

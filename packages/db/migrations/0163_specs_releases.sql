-- SCP-4.1 (#1052): frozen versions of a whole project (apps/platform-api/src/specs/releases/). A release (or a
-- baseline) names, for every document in its scope, the version it held in one moment, and keeps a compact record of
-- the states beside the text: phases and approvals, work items, test cases with their last result, the features'
-- links, the requirements' sources and the open points. RPO-10 (#984) uses the same rows for a release of the code (name, repository, branch or
-- tag), planned or frozen.
--
-- spec_releases: the release itself. `state` goes from `planned` to `frozen` once and never back. `scope` is
-- `{"type":"project"}`, `{"type":"features","featureIds":[…]}` or `{"type":"specs","specIds":[…]}`; `counts` what the
-- freeze took and what it warned about (numbers only); `specs_root` and `steering_root` the repository folders of that
-- moment, so the files of its documents and the links between them keep their paths. A deleted release stays as a row with who deleted it, when and
-- why; what it held is deleted, and its name is free again.
--
-- spec_release_repositories: for each connected repository the branch, tag or commit the release stands for. The
-- repository's name is kept beside its id, so a disconnected repository still reads.
--
-- spec_release_documents: one row per document in the frozen release: the version (its text), and what the version row
-- does not hold: the title, the document's place in the feature tree and the spec it belonged to, as they were.
-- `document_id` has no foreign key: it is the document's identity for a comparison after the document is gone. The
-- foreign key to the version has no `on delete`, so no cleaning, purge or later code can delete a held version: its
-- transaction fails. It is checked at the commit, because deleting a project or an organisation deletes versions and
-- releases in one statement in no particular order. The cleaning jobs leave held versions out themselves
-- (versions/prune.ts, jobs.ts).
--
-- spec_release_approvals: the open approvals of the scope's phases in that moment. A table of its own, so a deleted
-- account is set to null as everywhere.
--
-- spec_release_records: the other states as JSON arrays of at most 1,000 entries a row (`part`), by `section`. Keys,
-- titles, states and ids; never a document's or a comment's text, never a person.
--
-- spec_projects.release_policy: for pending suggestions, open points and phases without approval, whether a freeze
-- only warns (the default) or stops: `{"pendingSuggestions":"stop"}`; a key left out warns.
--
-- spec_document_versions: the kind `baseline` (a version a freeze wrote because the text was newer than the last one),
-- and `upto_update_id`: the last stored editing update the version's text covers, so a freeze of hundreds of documents
-- loads only those edited since. Null for versions written before; those documents are read once and get it. The new
-- check allows every row the old one did, so it is added `not valid` and validated afterwards, as 0116 does.
--
-- Tenant convention: org_id, row-level security enabled and forced, the org_isolation, platform_roles and backup_read
-- policies, keys starting with org_id. Everything goes with its project and organisation. Expand only.
create table spec_releases (
  id uuid primary key,
  org_id uuid not null references organizations(id) on delete cascade,
  project_id uuid not null,
  name text not null check (char_length(name) between 1 and 100 and name !~ '[[:cntrl:]]'),
  kind text not null check (kind in ('baseline', 'release')),
  state text not null default 'planned' check (state in ('planned', 'frozen')),
  release_date date,
  note text not null default '' check (char_length(note) <= 2000),
  scope jsonb not null default '{"type": "project"}'::jsonb check (jsonb_typeof(scope) = 'object' and pg_column_size(scope) <= 65536),
  counts jsonb check (counts is null or (jsonb_typeof(counts) = 'object' and pg_column_size(counts) <= 8192)),
  version integer not null default 1 check (version >= 1),
  created_by uuid references users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  frozen_at timestamptz,
  frozen_by uuid references users(id) on delete set null,
  specs_root text check (char_length(specs_root) between 1 and 200),
  steering_root text check (char_length(steering_root) between 1 and 200),
  deleted_at timestamptz,
  deleted_by uuid references users(id) on delete set null,
  delete_reason text check (char_length(delete_reason) between 1 and 1000),
  check ((state = 'frozen') = (frozen_at is not null)),
  check (state = 'planned' or (counts is not null and specs_root is not null and steering_root is not null)),
  check ((deleted_at is null) = (delete_reason is null)),
  unique (org_id, id),
  foreign key (org_id, project_id) references spec_projects (org_id, id) on delete cascade
);
create unique index spec_releases_name_key on spec_releases (org_id, project_id, lower(name)) where deleted_at is null;
create index spec_releases_project_idx on spec_releases (org_id, project_id, created_at desc, id desc);
alter table spec_releases enable row level security;
alter table spec_releases force row level security;
create policy org_isolation on spec_releases
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on spec_releases as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on spec_releases as permissive for select to nexgile_backup using (true);

create table spec_release_repositories (
  id uuid primary key,
  org_id uuid not null,
  release_id uuid not null,
  repository_id uuid,
  full_name text not null check (char_length(full_name) between 1 and 300),
  ref_type text not null check (ref_type in ('branch', 'tag', 'commit')),
  ref text not null check (char_length(ref) between 1 and 255 and ref !~ '[[:cntrl:][:space:]]'),
  foreign key (org_id, release_id) references spec_releases (org_id, id) on delete cascade,
  foreign key (org_id, repository_id) references spec_project_repositories (org_id, id) on delete set null (repository_id)
);
create unique index spec_release_repositories_release_key on spec_release_repositories (org_id, release_id, repository_id);
create index spec_release_repositories_repository_idx on spec_release_repositories (org_id, repository_id) where repository_id is not null;
alter table spec_release_repositories enable row level security;
alter table spec_release_repositories force row level security;
create policy org_isolation on spec_release_repositories
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on spec_release_repositories as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on spec_release_repositories as permissive for select to nexgile_backup using (true);

create table spec_release_documents (
  org_id uuid not null,
  release_id uuid not null,
  document_id uuid not null,
  version_id uuid not null references spec_document_versions (id) deferrable initially deferred,
  revision bigint not null check (revision >= 0),
  kind text not null check (char_length(kind) between 1 and 40),
  name text check (char_length(name) between 1 and 64),
  title text not null check (char_length(title) between 1 and 200),
  parent_id uuid,
  position text check (char_length(position) <= 64),
  approved boolean not null default false,
  export_path text check (char_length(export_path) between 1 and 400),
  spec_id uuid,
  spec_slug text check (char_length(spec_slug) between 1 and 64),
  spec_title text check (char_length(spec_title) between 1 and 200),
  spec_type text check (spec_type in ('feature', 'bugfix')),
  -- True when this freeze wrote the version.
  written boolean not null default false,
  check ((spec_id is null) = (name is not null)),
  check ((spec_id is null) = (spec_slug is null) and (spec_id is null) = (spec_title is null) and (spec_id is null) = (spec_type is null)),
  primary key (org_id, release_id, document_id),
  foreign key (org_id, release_id) references spec_releases (org_id, id) on delete cascade
);
-- the cleaning jobs and the foreign key's own check look a version up across organisations
create index spec_release_documents_version_idx on spec_release_documents (version_id);
create index spec_release_documents_document_idx on spec_release_documents (org_id, document_id);
alter table spec_release_documents enable row level security;
alter table spec_release_documents force row level security;
create policy org_isolation on spec_release_documents
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on spec_release_documents as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on spec_release_documents as permissive for select to nexgile_backup using (true);

create table spec_release_approvals (
  org_id uuid not null,
  release_id uuid not null,
  -- The approval's own id (spec_phase_approvals.id); no foreign key, the approval goes with its spec.
  approval_id uuid not null,
  spec_id uuid not null,
  phase text not null check (phase in ('requirements', 'bugfix', 'design', 'tasks')),
  -- The step it was given in, as it was called (SGN-1); null for a policy without steps.
  step_name text check (char_length(step_name) between 1 and 60),
  user_id uuid references users(id) on delete set null,
  source text not null check (char_length(source) between 1 and 20),
  revision bigint not null check (revision >= 1),
  approved_at timestamptz not null,
  primary key (org_id, release_id, approval_id),
  foreign key (org_id, release_id) references spec_releases (org_id, id) on delete cascade
);
create index spec_release_approvals_spec_idx on spec_release_approvals (org_id, release_id, spec_id, phase);
alter table spec_release_approvals enable row level security;
alter table spec_release_approvals force row level security;
create policy org_isolation on spec_release_approvals
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on spec_release_approvals as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on spec_release_approvals as permissive for select to nexgile_backup using (true);

create table spec_release_records (
  org_id uuid not null,
  release_id uuid not null,
  section text not null check (section in ('specs', 'workItems', 'testCases', 'featureLinks', 'sources', 'openPoints')),
  part integer not null check (part >= 0),
  entries jsonb not null check (jsonb_typeof(entries) = 'array' and jsonb_array_length(entries) between 1 and 1000),
  primary key (org_id, release_id, section, part),
  foreign key (org_id, release_id) references spec_releases (org_id, id) on delete cascade
);
alter table spec_release_records enable row level security;
alter table spec_release_records force row level security;
create policy org_isolation on spec_release_records
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on spec_release_records as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on spec_release_records as permissive for select to nexgile_backup using (true);

alter table spec_projects add column release_policy jsonb not null default '{}'::jsonb
  check (jsonb_typeof(release_policy) = 'object' and pg_column_size(release_policy) <= 1024);

alter table spec_document_versions add column upto_update_id bigint check (upto_update_id >= 0);
alter table spec_document_versions drop constraint spec_document_versions_kind_check;
alter table spec_document_versions add constraint spec_document_versions_kind_check
  check (kind in ('auto', 'named', 'approval', 'import', 'export', 'restore', 'baseline')) not valid;
alter table spec_document_versions validate constraint spec_document_versions_kind_check;

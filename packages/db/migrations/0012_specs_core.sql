-- SPC-01: the shared spec store. Spec projects, their members and connected repositories, specs, their documents
-- (the live Markdown copy and metadata), document versions and project activity (apps/platform-api/src/specs).
--
-- Every table follows the tenant convention (org_id, row-level security enabled and forced, the org_isolation policy,
-- an index starting with org_id); handlers reach them only through Db.withOrg. Children point at their parent with
-- a foreign key on (org_id, <parent id>), so a row can only ever name a parent of its own organisation: foreign-key
-- checks bypass row-level security, and a key on the id alone would accept another organisation's id.
--
-- Ids are UUIDv7 made by the service (Bun.randomUUIDv7()); times that rules depend on (soft deletes, the 30-day
-- restore window) are written by the service from its own clock, so tests can move it.

-- Lets connected repositories point at (org_id, id) of PLT-05's repositories (see above).
create unique index repositories_org_id_id_key on repositories (org_id, id);

create table spec_projects (
  id uuid primary key,
  org_id uuid not null references organizations(id),
  key text not null check (key ~ '^[A-Z][A-Z0-9]{1,5}$'),
  name text not null check (length(name) between 1 and 120),
  description text check (length(description) <= 2000),
  visibility text not null check (visibility in ('private', 'organisation')),
  -- The next work item number of the project key (SPC-10); the key is locked once it is above 1.
  next_item_number integer not null default 1 check (next_item_number >= 1),
  created_by uuid references users(id),
  archived_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (org_id, key),
  unique (org_id, id)
);
-- The project list: newest first, by (created_at, id).
create index spec_projects_org_id_created_at_idx on spec_projects (org_id, created_at desc, id desc);
create index spec_projects_archived_at_idx on spec_projects (archived_at) where archived_at is not null;
alter table spec_projects enable row level security;
alter table spec_projects force row level security;
create policy org_isolation on spec_projects
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);

create table spec_project_members (
  org_id uuid not null,
  project_id uuid not null,
  user_id uuid not null references users(id),
  role text not null check (role in ('owner', 'admin', 'editor', 'commenter', 'viewer')),
  added_by uuid references users(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (project_id, user_id),
  foreign key (org_id, project_id) references spec_projects (org_id, id) on delete cascade
);
create index spec_project_members_org_id_project_id_idx on spec_project_members (org_id, project_id, created_at, user_id);
create index spec_project_members_user_id_idx on spec_project_members (user_id);
alter table spec_project_members enable row level security;
alter table spec_project_members force row level security;
create policy org_isolation on spec_project_members
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);

-- At least one owner per project. The check runs when the transaction commits (or at `set constraints … immediate`)
-- and first locks the project row, so two transactions that each remove a different owner are checked one after
-- the other and the second one sees the first one's change: one of them fails. A project being deleted is skipped.
create function spec_project_has_owner() returns trigger language plpgsql as $$
declare
  pid uuid;
begin
  pid := coalesce(old.project_id, new.project_id);
  perform 1 from spec_projects p where p.id = pid for update;
  if not found then
    return null;
  end if;
  if not exists (select 1 from spec_project_members m where m.project_id = pid and m.role = 'owner') then
    raise exception 'a spec project needs at least one owner' using errcode = 'NX001';
  end if;
  return null;
end
$$;
create constraint trigger spec_project_members_owner
  after update or delete on spec_project_members
  deferrable initially deferred
  for each row execute function spec_project_has_owner();
-- A new project is created with its first owner in the same transaction.
create function spec_project_created_with_owner() returns trigger language plpgsql as $$
begin
  if exists (select 1 from spec_projects p where p.id = new.id)
     and not exists (select 1 from spec_project_members m where m.project_id = new.id and m.role = 'owner') then
    raise exception 'a spec project needs at least one owner' using errcode = 'NX001';
  end if;
  return null;
end
$$;
create constraint trigger spec_projects_owner
  after insert on spec_projects
  deferrable initially deferred
  for each row execute function spec_project_created_with_owner();

create table spec_project_repositories (
  id uuid primary key,
  org_id uuid not null,
  project_id uuid not null,
  git_repository_id uuid not null,
  -- Relative POSIX paths: no leading '/', no backslash, no '.' or '..' segment, no '.git' segment, at most 200 characters.
  specs_root text not null default '.nexgile/specs' check (length(specs_root) between 1 and 200 and specs_root !~ '(^/|\\|//|/$|(^|/)\.{1,2}(/|$)|(^|/)\.git(/|$))'),
  steering_root text not null default '.nexgile/steering' check (length(steering_root) between 1 and 200 and steering_root !~ '(^/|\\|//|/$|(^|/)\.{1,2}(/|$)|(^|/)\.git(/|$))'),
  -- PLT-07's workspace for this repository; no foreign key, no issue of this epic writes it yet.
  workspace_id uuid,
  created_by uuid references users(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (project_id, git_repository_id),
  unique (org_id, id),
  foreign key (org_id, project_id) references spec_projects (org_id, id) on delete cascade,
  foreign key (org_id, git_repository_id) references repositories (org_id, id)
);
create index spec_project_repositories_org_id_project_id_idx on spec_project_repositories (org_id, project_id, created_at, id);
create index spec_project_repositories_repository_idx on spec_project_repositories (org_id, git_repository_id);
alter table spec_project_repositories enable row level security;
alter table spec_project_repositories force row level security;
create policy org_isolation on spec_project_repositories
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);

create table specs (
  id uuid primary key,
  org_id uuid not null,
  project_id uuid not null,
  slug text not null check (slug ~ '^[a-z0-9][a-z0-9-]{0,63}$'),
  title text not null check (length(title) between 1 and 200),
  type text not null check (type in ('feature', 'bugfix')),
  -- A SpecWorkflowState without sessionId (packages/spec-model flows.ts).
  workflow jsonb not null check (jsonb_typeof(workflow) = 'object'),
  -- The connected repository the spec lives in (a row of spec_project_repositories), if any.
  repository_id uuid,
  created_by uuid references users(id),
  deleted_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (org_id, id),
  foreign key (org_id, project_id) references spec_projects (org_id, id) on delete cascade,
  foreign key (org_id, repository_id) references spec_project_repositories (org_id, id) on delete set null (repository_id)
);
-- One live spec per slug in a project; a soft-deleted spec's slug can be used again.
create unique index specs_project_id_slug_key on specs (project_id, slug) where deleted_at is null;
-- The spec list: most recently changed first, by (updated_at, id).
create index specs_org_id_project_id_updated_at_idx on specs (org_id, project_id, updated_at desc, id desc);
create index specs_deleted_at_idx on specs (deleted_at) where deleted_at is not null;
alter table specs enable row level security;
alter table specs force row level security;
create policy org_isolation on specs
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);

create table spec_documents (
  id uuid primary key,
  org_id uuid not null,
  project_id uuid not null,
  -- null: a project-level document (product, steering, system design), named by `name`.
  spec_id uuid,
  kind text not null check (kind in ('requirements', 'bugfix', 'design', 'tasks', 'product', 'steering', 'system_design')),
  name text check (name ~ '^[a-z0-9][a-z0-9-]{0,63}$'),
  title text not null check (length(title) between 1 and 200),
  -- The materialized Markdown; written only by SPC-02 (and the create route here). 512 KB is the document limit.
  markdown text not null check (octet_length(markdown) <= 524288),
  markdown_sha256 text not null check (markdown_sha256 ~ '^[0-9a-f]{64}$'),
  size_bytes integer not null check (size_bytes >= 0),
  revision bigint not null default 1 check (revision >= 1),
  lock text not null default 'none' check (lock in ('none', 'approved')),
  deleted_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check ((spec_id is null) = (name is not null)),
  unique (org_id, id),
  foreign key (org_id, project_id) references spec_projects (org_id, id) on delete cascade,
  foreign key (org_id, spec_id) references specs (org_id, id) on delete cascade
);
create unique index spec_documents_spec_id_kind_key on spec_documents (spec_id, kind) where spec_id is not null;
create unique index spec_documents_project_kind_name_key on spec_documents (project_id, kind, name) where spec_id is null;
create index spec_documents_org_id_project_id_spec_id_idx on spec_documents (org_id, project_id, spec_id);
create index spec_documents_spec_idx on spec_documents (org_id, spec_id) where spec_id is not null;
alter table spec_documents enable row level security;
alter table spec_documents force row level security;
create policy org_isolation on spec_documents
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);

create table spec_document_versions (
  id uuid primary key,
  org_id uuid not null,
  document_id uuid not null,
  project_id uuid not null,
  kind text not null check (kind in ('auto', 'named', 'approval', 'import', 'export', 'restore')),
  name text check (length(name) between 1 and 100),
  -- The CRDT snapshot of the version (SPC-02); null for versions written before a live state exists.
  state bytea,
  markdown text not null check (octet_length(markdown) <= 524288),
  markdown_sha256 text not null check (markdown_sha256 ~ '^[0-9a-f]{64}$'),
  created_by uuid references users(id),
  source jsonb check (source is null or jsonb_typeof(source) = 'object'),
  created_at timestamptz not null default now(),
  foreign key (org_id, document_id) references spec_documents (org_id, id) on delete cascade,
  foreign key (org_id, project_id) references spec_projects (org_id, id) on delete cascade
);
create index spec_document_versions_document_idx on spec_document_versions (org_id, document_id, created_at desc, id desc);
create index spec_document_versions_project_idx on spec_document_versions (org_id, project_id);
alter table spec_document_versions enable row level security;
alter table spec_document_versions force row level security;
create policy org_isolation on spec_document_versions
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);

-- Append-only: the request role may insert and read; rows go only with their project or spec (the purge, through
-- the foreign keys' cascades). The event stream of SPC-02 resumes from `id`, an identity column (its sequence needs
-- no grant of its own: inserting into the table is enough).
create table spec_activity (
  id bigint generated always as identity primary key,
  org_id uuid not null,
  project_id uuid not null,
  actor_user_id uuid references users(id),
  source text not null check (source in ('person', 'agent', 'automation', 'mcp', 'api', 'github', 'system')),
  source_ref text check (length(source_ref) <= 200),
  chain_depth smallint not null default 0 check (chain_depth between 0 and 100),
  verb text not null check (verb ~ '^specs\.[a-z_]+\.[a-z_]+$'),
  object_type text not null check (object_type ~ '^[a-z][a-z0-9_]{0,62}$'),
  object_id text not null check (length(object_id) between 1 and 200),
  -- The spec of the event, if any, so purging a spec removes its activity.
  spec_id uuid,
  data jsonb not null default '{}' check (jsonb_typeof(data) = 'object'),
  at timestamptz not null default now(),
  foreign key (org_id, project_id) references spec_projects (org_id, id) on delete cascade,
  foreign key (org_id, spec_id) references specs (org_id, id) on delete cascade
);
create index spec_activity_org_id_project_id_idx on spec_activity (org_id, project_id, id desc);
create index spec_activity_spec_idx on spec_activity (org_id, spec_id) where spec_id is not null;
alter table spec_activity enable row level security;
alter table spec_activity force row level security;
create policy org_isolation on spec_activity
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
revoke update, delete on spec_activity from nexgile_app;

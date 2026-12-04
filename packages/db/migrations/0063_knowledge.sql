-- SAG-02: knowledge files (apps/platform-api/src/knowledge). Files people put into a spec project, or once for the
-- whole organisation, and short Markdown notes; agents (SAG-01 snippets, HND-01's MCP tools) find passages of them.
--
-- knowledge_files: one row per file name in a project (project_id) or in the organisation (project_id null). Its
-- bytes are PLT-17 objects of class `knowledge` (owner_ref `knowledge_file:<id>`), one per version. Status:
-- uploading (the browser is sending version current_version), processing (the ingest job converts it), ready,
-- refused (the secret check found a rule; refused_reason names the rule and line, never the value), failed
-- (failed_reason: timeout, too_large, convert_error, upload_rejected) or deleted (left search at once; the
-- `knowledge.purge` job deletes the objects and then the rows).
--
-- knowledge_chunks: the text of a file's current version cut by headings (at most 1,500 characters with 150 of
-- overlap). `tsv` is generated from immutable functions only (`to_tsvector` with a named configuration and `||`);
-- `heading_text` is `heading_path` joined with ' > ' by the ingest job, because array_to_string is only stable.
-- project_id is copied from the file (null: an organisation file), so a search filters chunks without a join.
--
-- knowledge_links: a file linked to a work item or a spec document (SAG-02 step 8); its text comes first in that
-- target's agent snippets and its name in the item's brief.
--
-- agent_jobs.knowledge_used: the file versions a SAG-01 job's prompt quoted, `[{ fileId, version }]`.
--
-- People: created_by and uploaded_by become null when the person is deleted (OPS-07 keeps the files with the
-- organisation and shows "Deleted user"). Version objects: a version row goes with its object (PLT-17 removes the
-- object of an upload that was rejected or never finished). Tenant convention: org_id, row-level security enabled
-- and forced, the org_isolation and platform_roles policies, indexes starting with org_id. Everything goes with the
-- organisation. Forward only (docs/cloud/database.md); apps/platform-api/scripts/knowledge-rollback.ts removes the
-- objects and then the tables and the column, should the feature be taken out.

create table knowledge_files (
  id uuid primary key,
  org_id uuid not null references organizations(id) on delete cascade,
  -- Null: an organisation file, which every member can read.
  project_id uuid references spec_projects(id) on delete cascade,
  name text not null check (length(name) between 1 and 255),
  kind text not null check (kind in ('file', 'note')),
  current_version integer not null default 1 check (current_version >= 1),
  status text not null check (status in ('uploading', 'processing', 'ready', 'refused', 'failed', 'deleted')),
  refused_reason text check (length(refused_reason) <= 200),
  failed_reason text check (failed_reason in ('timeout', 'too_large', 'convert_error', 'upload_rejected')),
  created_by uuid references users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (org_id, id),
  -- One name per project, and one per organisation among its organisation files (PostgreSQL 15 and later).
  unique nulls not distinct (org_id, project_id, name)
);
-- A project's files (the list, its count limit).
create index knowledge_files_org_id_project_idx on knowledge_files (org_id, project_id, name);
alter table knowledge_files enable row level security;
alter table knowledge_files force row level security;
create policy org_isolation on knowledge_files
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on knowledge_files as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);

create table knowledge_versions (
  org_id uuid not null references organizations(id) on delete cascade,
  file_id uuid not null,
  version integer not null check (version >= 1),
  -- The PLT-17 object of class `knowledge` that holds this version's bytes.
  object_id uuid not null references objects(id) on delete cascade,
  content_type text not null check (length(content_type) <= 255),
  size_bytes bigint not null check (size_bytes >= 0),
  sha256 text not null check (sha256 ~ '^[0-9a-f]{64}$'),
  uploaded_by uuid references users(id) on delete set null,
  uploaded_at timestamptz not null default now(),
  primary key (file_id, version),
  unique (object_id),
  foreign key (org_id, file_id) references knowledge_files (org_id, id) on delete cascade
);
create index knowledge_versions_org_id_file_idx on knowledge_versions (org_id, file_id);
alter table knowledge_versions enable row level security;
alter table knowledge_versions force row level security;
create policy org_isolation on knowledge_versions
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on knowledge_versions as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);

create table knowledge_chunks (
  id bigint generated always as identity primary key,
  org_id uuid not null references organizations(id) on delete cascade,
  file_id uuid not null,
  version integer not null check (version >= 1),
  project_id uuid,
  ordinal integer not null check (ordinal >= 0),
  heading_path text[] not null,
  heading_text text not null,
  text text not null check (length(text) <= 4000),
  tsv tsvector generated always as (to_tsvector('english', heading_text || ' ' || text)) stored,
  unique (file_id, version, ordinal),
  foreign key (org_id, file_id) references knowledge_files (org_id, id) on delete cascade
);
create index knowledge_chunks_tsv on knowledge_chunks using gin (tsv);
create index knowledge_chunks_org_id_project_idx on knowledge_chunks (org_id, project_id);
alter table knowledge_chunks enable row level security;
alter table knowledge_chunks force row level security;
create policy org_isolation on knowledge_chunks
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on knowledge_chunks as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);

create table knowledge_links (
  id uuid primary key,
  org_id uuid not null references organizations(id) on delete cascade,
  file_id uuid not null,
  target_type text not null check (target_type in ('work_item', 'document')),
  target_id uuid not null,
  created_by uuid references users(id) on delete set null,
  created_at timestamptz not null default now(),
  unique (file_id, target_type, target_id),
  foreign key (org_id, file_id) references knowledge_files (org_id, id) on delete cascade
);
create index knowledge_links_org_id_target_idx on knowledge_links (org_id, target_type, target_id);
alter table knowledge_links enable row level security;
alter table knowledge_links force row level security;
create policy org_isolation on knowledge_links
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on knowledge_links as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);

alter table agent_jobs add column knowledge_used jsonb not null default '[]' check (jsonb_typeof(knowledge_used) = 'array');

-- SRC-1 (#890): where a knowledge file comes from (apps/platform-api/src/knowledge/sources.ts).
--
-- knowledge_sources: one place that files come from, in a project (`project_id`) or, with `project_id` null, among the
-- organisation's own files, like a folder. `kind` is `api` for a script that pushes files with an API token; later
-- stories add connectors (the API checks the names it knows, so an older release still reads a newer kind).
--
-- knowledge_files: a file of a source keeps the id it has there (`external_id`), its address (`source_url`, https only,
-- checked by the API) and whether it is still there (`source_state`: `current`, or `withdrawn` once a full run did not
-- name it; the copy stays). knowledge_versions: which version of the original it holds and when that was changed there.
-- A deleted file, and a file whose source is deleted, lets go of all of them. One file per source and id: the unique
-- index is 0153's, built concurrently.
--
-- People: created_by becomes null when the person is deleted. Tenant convention: org_id, row-level security enabled
-- and forced, the org_isolation, platform_roles and backup_read policies, keys starting with org_id. Everything goes
-- with the project, or with the organisation. Expand only: a new table and nullable columns nothing before this
-- release reads; the foreign key is added `not valid` and validated afterwards.
create table knowledge_sources (
  id uuid not null,
  org_id uuid not null references organizations (id) on delete cascade,
  -- Null: a source of the organisation's own knowledge files.
  project_id uuid,
  kind text not null check (kind ~ '^[a-z][a-z0-9_]{0,39}$'),
  name text not null check (char_length(name) between 1 and 100),
  state text not null default 'active' check (state ~ '^[a-z][a-z0-9_]{0,39}$'),
  -- When a full run last said which files are still at the source; null before the first.
  last_full_run_at timestamptz,
  -- The files a script was given an upload address for in the hour that began at sent_since (600 an hour).
  sent_since timestamptz,
  sent_count integer not null default 0 check (sent_count >= 0),
  created_by uuid references users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (org_id, id),
  foreign key (org_id, project_id) references spec_projects (org_id, id) on delete cascade
);
-- One name per place, in any case (PostgreSQL 15 and later: the organisation's null project counts too).
create unique index knowledge_sources_name on knowledge_sources (org_id, project_id, lower(name)) nulls not distinct;
alter table knowledge_sources enable row level security;
alter table knowledge_sources force row level security;
create policy org_isolation on knowledge_sources
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on knowledge_sources as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on knowledge_sources as permissive for select to nexgile_backup using (true);

alter table knowledge_files add column source_id uuid;
alter table knowledge_files add column external_id text check (char_length(external_id) between 1 and 500);
alter table knowledge_files add column source_url text check (char_length(source_url) <= 2048);
alter table knowledge_files add column source_state text check (source_state in ('current', 'withdrawn'));
alter table knowledge_files
  add constraint knowledge_files_source_fk foreign key (org_id, source_id) references knowledge_sources (org_id, id) on delete set null (source_id) not valid;
alter table knowledge_files validate constraint knowledge_files_source_fk;

alter table knowledge_versions add column source_version text check (char_length(source_version) <= 200);
alter table knowledge_versions add column source_modified_at timestamptz;

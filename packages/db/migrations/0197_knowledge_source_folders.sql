-- SRC-3.1 (#898): the folders of a connected source, the place it was chosen from, and who changed an original
-- (apps/platform-api/src/knowledge/sync-tree.ts, connectors/sharepoint.ts).
--
-- knowledge_source_folders: the tree of folders a source lists, by the source's own ids, with which the sync finds where
-- an original is. `run_id` is the last run that listed the folder. A list of changes names a folder that was renamed,
-- moved or removed, but not the files in it, so what it was before is kept until everything was listed once more or the
-- folder turned out to be outside the chosen place: `moved` with `was_parent_id`, and `gone`.
--
-- knowledge_sources: `place`, what the connector needs to find the chosen place again (its ids and its names for people,
-- never a secret); `top_folder`, the listed folder below which everything belongs to the source (null: all of it);
-- `filters`, the types, the largest size, the earliest change and the folders to leave out that a person chose.
-- knowledge_sync_runs: `to_place`, set once everything is listed and the originals wait for their places in the tree.
-- knowledge_versions: `source_modified_by`, the name of who made this version at the source, for people to read.
--
-- Tenant convention: org_id, row-level security enabled and forced, the org_isolation, platform_roles and backup_read
-- policies, keys starting with org_id. The folders go with the source, or with the organisation. Expand only: a new
-- table, and columns that are nullable or have a constant default. No row is rewritten.
create table knowledge_source_folders (
  org_id uuid not null references organizations (id) on delete cascade,
  source_id uuid not null,
  external_id text not null check (char_length(external_id) between 1 and 500),
  -- Null for the top of the listing.
  parent_id text check (char_length(parent_id) between 1 and 500),
  name text not null check (char_length(name) <= 100),
  run_id uuid not null,
  moved boolean not null default false,
  was_parent_id text check (char_length(was_parent_id) between 1 and 500),
  gone boolean not null default false,
  primary key (org_id, source_id, external_id),
  foreign key (org_id, source_id) references knowledge_sources (org_id, id) on delete cascade
);
alter table knowledge_source_folders enable row level security;
alter table knowledge_source_folders force row level security;
create policy org_isolation on knowledge_source_folders
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on knowledge_source_folders as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on knowledge_source_folders as permissive for select to nexgile_backup using (true);

alter table knowledge_sources add column place jsonb check (jsonb_typeof(place) = 'object' and octet_length(place::text) <= 16384);
alter table knowledge_sources add column top_folder text check (char_length(top_folder) between 1 and 500);
alter table knowledge_sources add column filters jsonb check (jsonb_typeof(filters) = 'object' and octet_length(filters::text) <= 65536);

alter table knowledge_sync_runs add column to_place boolean not null default false;

alter table knowledge_versions add column source_modified_by text check (char_length(source_modified_by) <= 200);

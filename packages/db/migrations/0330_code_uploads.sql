-- RPO-17 (#991): code that is uploaded as an archive (zip, tar, tar.gz) instead of read from a Git host.
-- apps/platform-api/src/specs/code-imports, docs/cloud/code-upload.md.
--
-- An uploaded folder of code is a code import as a database export is (0215), of the new kind `archive`: a repository of its
-- project that the platform keeps itself, one commit for each upload. It can have 200,000 files, so their contents are not
-- rows: they are in object storage, in segments of some 16 MB that hold them as a Git pack does, one after the other.
-- Trees and commits stay rows, because every read of a version goes through them. Expand only: the release before this one
-- makes no such import and reads none.
alter table code_imports drop constraint if exists code_imports_kind_check;
alter table code_imports add constraint code_imports_kind_check check (kind in ('database', 'archive')) not valid;
alter table code_imports validate constraint code_imports_kind_check;

-- named, dated: what the person called the delivery and the day it is of; the commit has them as its message and date.
-- upload_id: the upload in parts while it goes on; object_id is then the id that the stored file will have.
-- failed_path: the file of the archive that failure is about.
alter table code_import_versions
  add column named text,
  add column dated date,
  add column upload_id text,
  add column failed_path text;
alter table code_import_versions
  add constraint code_import_versions_named_check check (length(named) between 1 and 200) not valid,
  add constraint code_import_versions_upload_id_check check (length(upload_id) between 1 and 4096) not valid,
  add constraint code_import_versions_failed_path_check check (length(failed_path) between 1 and 1000) not valid;
alter table code_import_versions validate constraint code_import_versions_named_check;
alter table code_import_versions validate constraint code_import_versions_upload_id_check;
alter table code_import_versions validate constraint code_import_versions_failed_path_check;

-- One stored object with the files that came with a version, in the order of their ids.
create table code_import_segments (
  id uuid primary key,
  org_id uuid not null,
  import_id uuid not null,
  version int not null check (version >= 1),
  object_id uuid not null,
  size_bytes int not null check (size_bytes >= 1),
  objects int not null check (objects >= 1),
  foreign key (org_id, import_id) references code_imports (org_id, id) on delete cascade
);
create index code_import_segments_org_id_import_id_idx on code_import_segments (org_id, import_id, version, id);

-- A file of an archive is in a segment, from segment_at on: Git's pack entry, segment_length bytes with its head. Every
-- other object has its packed content in data, as before.
alter table code_import_objects alter column data drop not null;
alter table code_import_objects
  add column segment_id uuid,
  add column segment_at int,
  add column segment_length int;
alter table code_import_objects
  add constraint code_import_objects_place_check
  check (case when data is null then segment_id is not null and segment_at >= 0 and segment_length >= 1 else segment_id is null end) not valid;
alter table code_import_objects validate constraint code_import_objects_place_check;

alter table code_import_segments enable row level security;
alter table code_import_segments force row level security;
create policy org_isolation on code_import_segments
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on code_import_segments as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on code_import_segments as permissive for select to nexgile_backup using (true);
-- people with a role on a part of a project, and guests, see it when they see its import, which is never (project_area_policies)
create policy area_limit on code_import_segments as restrictive for select to nexgile_app using ((select public.area_open())
  or exists (select 1 from public.code_imports parent where parent.org_id = code_import_segments.org_id and parent.id = code_import_segments.import_id));

-- KNW-2 (#1941): what somebody deleted of the knowledge with everything below it can be brought back together for 30 days
-- (apps/platform-api/src/knowledge/tree/deleting.ts, docs/specs/knowledge.md#delete-and-bring-back).
--
-- knowledge_deletions: one row for each time somebody deleted a page, a folder or a file from the tree, until it is brought back or gone for
-- good. `name`, `kind`, `parent_id` and `position` are those of what was deleted, `above` the pages it was below, `folders` the folders that went with it (their rows in
-- knowledge_folders are deleted): id, parentId, name, pageId, position, createdBy, createdAt, and
-- takesMail: the project's address for emails led there.
--
-- knowledge_files.deletion_id: the row of a file that was deleted this way, and is `deleted` for everything else in the meantime: its
-- passages, links and versions stay with it. knowledge_files.deleted_from: what the row said before: its name, state, folder and source.
--
-- Tenant convention: org_id, row-level security enabled and forced, the org_isolation, platform_roles, backup_read, area_limit and
-- private_area policies. Expand only: a new table and two nullable columns. The release before this one shows nothing of them.
create table knowledge_deletions (
  id uuid not null,
  org_id uuid not null references organizations(id) on delete cascade,
  project_id uuid,
  kind text not null check (kind in ('page', 'folder', 'file')),
  name text not null check (length(name) between 1 and 255),
  parent_id uuid,
  position text collate "C",
  above uuid[] not null default '{}',
  folders jsonb not null default '[]' check (jsonb_typeof(folders) = 'array'),
  deleted_by uuid references users(id) on delete set null,
  deleted_at timestamptz not null default now(),
  primary key (org_id, id),
  foreign key (org_id, project_id) references spec_projects (org_id, id) on delete cascade
);
create index knowledge_deletions_place on knowledge_deletions (org_id, project_id, deleted_at desc);
create index knowledge_deletions_due on knowledge_deletions (deleted_at);
create index knowledge_deletions_deleted_by on knowledge_deletions (deleted_by) where deleted_by is not null;
alter table knowledge_deletions enable row level security;
alter table knowledge_deletions force row level security;
create policy org_isolation on knowledge_deletions
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on knowledge_deletions as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on knowledge_deletions as permissive for select to nexgile_backup using (true);
create policy area_limit on knowledge_deletions as restrictive for select to nexgile_app
  using ((select public.area_open()) or (project_id is null and (select public.guest_open())) or project_id <> all ((select array(select public.area_projects()))::uuid[]));
create policy private_area on knowledge_deletions as restrictive for select to nexgile_app
  using ((select public.private_areas_open()) or project_id is null or project_id not in (select public.private_areas_shut()));

alter table knowledge_files add column deletion_id uuid;
alter table knowledge_files add column deleted_from jsonb;
alter table knowledge_files
  add constraint knowledge_files_deletion_fk foreign key (org_id, deletion_id) references knowledge_deletions (org_id, id) on delete set null (deletion_id) not valid,
  add constraint knowledge_files_deletion_check check (deletion_id is null or (status = 'deleted' and jsonb_typeof(deleted_from) = 'object')) not valid;
alter table knowledge_files validate constraint knowledge_files_deletion_fk;
alter table knowledge_files validate constraint knowledge_files_deletion_check;

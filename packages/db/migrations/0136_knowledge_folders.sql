-- KB-2 (#733): folders in a project's knowledge and in the organisation's own (apps/platform-api/src/knowledge/folders.ts).
--
-- A folder belongs to a project (`project_id`) or, with `project_id` null, to the organisation's own knowledge files,
-- like a file. It sits under another folder of the same place (`parent_id`, the API keeps it there and refuses a cycle
-- and more than five levels), or at the top. Folders are listed by name: one name per parent, any case. A file or note
-- is in at most one folder (`knowledge_files.folder_id`); a folder that holds files or folders cannot be deleted (the
-- API answers 409 `folder_not_empty`). A deleted file leaves its folder (the API clears `folder_id`; the foreign key's
-- `set null` covers a purge). Moving a file to another project or to the organisation takes it out of its folder.
--
-- People: created_by becomes null when the person is deleted. Tenant convention: org_id, row-level security enabled
-- and forced, the org_isolation, platform_roles and backup_read policies, keys starting with org_id. Everything goes
-- with the project, or with the organisation. Expand only: a new table and a nullable column nothing before this
-- release reads; the foreign key is added `not valid` and validated afterwards.
create table knowledge_folders (
  id uuid not null,
  org_id uuid not null references organizations (id) on delete cascade,
  -- Null: a folder of the organisation's own knowledge files.
  project_id uuid,
  parent_id uuid,
  name text not null check (char_length(name) between 1 and 100),
  created_by uuid references users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (org_id, id),
  check (parent_id is null or parent_id <> id),
  foreign key (org_id, project_id) references spec_projects (org_id, id) on delete cascade,
  foreign key (org_id, parent_id) references knowledge_folders (org_id, id)
);
-- One name per parent and place, in any case (PostgreSQL 15 and later: the top level's null parent counts too).
create unique index knowledge_folders_name on knowledge_folders (org_id, project_id, parent_id, lower(name)) nulls not distinct;
create index knowledge_folders_parent on knowledge_folders (org_id, parent_id) where parent_id is not null;
alter table knowledge_folders enable row level security;
alter table knowledge_folders force row level security;
create policy org_isolation on knowledge_folders
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on knowledge_folders as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on knowledge_folders as permissive for select to nexgile_backup using (true);

alter table knowledge_files add column folder_id uuid;
alter table knowledge_files
  add constraint knowledge_files_folder_fk foreign key (org_id, folder_id) references knowledge_folders (org_id, id) on delete set null (folder_id) not valid;
alter table knowledge_files validate constraint knowledge_files_folder_fk;
create index knowledge_files_folder on knowledge_files (org_id, folder_id) where folder_id is not null;

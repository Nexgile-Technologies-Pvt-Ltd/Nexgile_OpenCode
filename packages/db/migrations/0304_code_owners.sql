-- RPO-12: who owns the code of a project's repositories (apps/platform-api/src/specs/code-owners).
--
-- spec_code_owner_files: the CODEOWNERS file of a connected repository as it was read last, at the head of its default
--     branch. path null: it has none. content null with a path: it is larger than what is read. The names in it are text
--     from the repository.
-- spec_code_owner_people: who an owner that such a file names (`owner`, in lower case) is in this project, where a person
--     said so; each person is a row. Without one, whoever linked the GitHub account of that name, or has that address, counts.
--
-- Expand only: two new tables.
create table spec_code_owner_files (
  org_id uuid not null,
  project_id uuid not null,
  repository_id uuid not null,
  commit_sha text not null check (length(commit_sha) between 7 and 64),
  path text check (length(path) between 1 and 200),
  blob_sha text check (length(blob_sha) between 7 and 64),
  content text check (octet_length(content) <= 1048576),
  read_at timestamptz not null default now(),
  primary key (org_id, repository_id),
  check ((path is null) = (blob_sha is null)),
  check (path is not null or content is null),
  foreign key (org_id, project_id) references spec_projects (org_id, id) on delete cascade,
  foreign key (org_id, repository_id) references spec_project_repositories (org_id, id) on delete cascade
);
create index spec_code_owner_files_project_idx on spec_code_owner_files (org_id, project_id);

create table spec_code_owner_people (
  org_id uuid not null,
  project_id uuid not null,
  owner text not null check (length(owner) between 1 and 255 and owner = lower(owner)),
  user_id uuid not null references users (id) on delete cascade,
  set_by uuid references users (id) on delete set null,
  set_at timestamptz not null default now(),
  primary key (org_id, project_id, owner, user_id),
  foreign key (org_id, project_id) references spec_projects (org_id, id) on delete cascade
);
create index spec_code_owner_people_user_idx on spec_code_owner_people (user_id);
create index spec_code_owner_people_set_by_idx on spec_code_owner_people (set_by) where set_by is not null;

alter table spec_code_owner_files enable row level security;
alter table spec_code_owner_files force row level security;
create policy org_isolation on spec_code_owner_files
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on spec_code_owner_files as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on spec_code_owner_files as permissive for select to nexgile_backup using (true);
create policy area_limit on spec_code_owner_files as restrictive for select to nexgile_app using ((select public.area_open()) or project_id <> all ((select array(select public.area_projects()))::uuid[]));

alter table spec_code_owner_people enable row level security;
alter table spec_code_owner_people force row level security;
create policy org_isolation on spec_code_owner_people
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on spec_code_owner_people as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on spec_code_owner_people as permissive for select to nexgile_backup using (true);
create policy area_limit on spec_code_owner_people as restrictive for select to nexgile_app using ((select public.area_open()) or project_id <> all ((select array(select public.area_projects()))::uuid[]));

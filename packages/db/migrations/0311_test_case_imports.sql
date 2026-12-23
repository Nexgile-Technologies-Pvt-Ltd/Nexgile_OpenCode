-- 0311_test_case_imports: DBR-7, test cases that came from another tool (apps/platform-api/src/testing/imports,
-- docs/specs/tests.md, "Cases from another tool").
--
-- test_case_origins: where a case came from. tool is the tool's name without case and signs, tool_name as the person wrote
-- it. external_key is the case's key there, with its folder in front where a tool gives a name once per folder only; a
-- second import finds the case by it, also when it was deleted here. folder, url and refs (the requirements the tool had it
-- linked to) are what the last file said. imported holds a digest of each part as it was written (`title`, `description`,
-- `preconditions`, `steps`), so that the next import can tell what was changed here from what was changed there; never the
-- text. import_id is the import that wrote it last.
--
-- test_case_import_tools: for each tool the columns of its last import in the project, by their headings, and who made it.
--
-- People: imported_by becomes null when the person is deleted. Tenant convention: org_id, row-level security enabled and
-- forced, the org_isolation, platform_roles and backup_read policies, area_limit for people with a part of a project
-- (0294), indexes starting with org_id. Rows go with their organisation, project and case. Expand only. Rollback: drop both
-- tables; the cases stay.
create table test_case_origins (
  org_id uuid not null references organizations(id) on delete cascade,
  project_id uuid not null,
  case_id uuid not null,
  tool text not null check (char_length(tool) between 1 and 40),
  tool_name text not null check (char_length(tool_name) between 1 and 40),
  external_key text not null check (char_length(external_key) between 1 and 400),
  folder text check (char_length(folder) between 1 and 500),
  url text check (char_length(url) between 1 and 2000),
  refs text check (char_length(refs) between 1 and 1000),
  imported jsonb not null check (jsonb_typeof(imported) = 'object' and octet_length(imported::text) <= 1000),
  import_id uuid not null,
  imported_by uuid references users(id) on delete set null,
  first_imported_at timestamptz not null,
  imported_at timestamptz not null,
  primary key (org_id, case_id),
  unique (org_id, project_id, tool, external_key),
  foreign key (org_id, project_id) references spec_projects (org_id, id) on delete cascade,
  foreign key (org_id, case_id) references test_cases (org_id, id) on delete cascade
);
alter table test_case_origins enable row level security;
alter table test_case_origins force row level security;
create policy org_isolation on test_case_origins
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on test_case_origins as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on test_case_origins as permissive for select to nexgile_backup using (true);
create policy area_limit on test_case_origins as restrictive for select to nexgile_app using ((select public.area_open())
  or exists (select 1 from public.test_cases c where c.org_id = test_case_origins.org_id and c.id = test_case_origins.case_id));

create table test_case_import_tools (
  org_id uuid not null references organizations(id) on delete cascade,
  project_id uuid not null,
  tool text not null check (char_length(tool) between 1 and 40),
  tool_name text not null check (char_length(tool_name) between 1 and 40),
  mapping jsonb not null check (jsonb_typeof(mapping) = 'object' and octet_length(mapping::text) <= 16384),
  imported_by uuid references users(id) on delete set null,
  imported_at timestamptz not null,
  primary key (org_id, project_id, tool),
  foreign key (org_id, project_id) references spec_projects (org_id, id) on delete cascade
);
alter table test_case_import_tools enable row level security;
alter table test_case_import_tools force row level security;
create policy org_isolation on test_case_import_tools
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on test_case_import_tools as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on test_case_import_tools as permissive for select to nexgile_backup using (true);
create policy area_limit on test_case_import_tools as restrictive for select to nexgile_app
  using ((select public.area_open()) or project_id <> all ((select array(select public.area_projects()))::uuid[]));

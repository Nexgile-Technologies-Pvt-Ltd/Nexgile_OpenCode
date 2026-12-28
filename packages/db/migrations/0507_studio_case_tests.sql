-- QUA-3 (#2043): tests out of real cases, as the connected Runtimes propose them (apps/platform-api/src/studio/case-tests,
-- docs/agents/case-tests.md). Two people of the Runtime have agreed to each one, and made-up data stands in the place of everybody's.
--
-- studio_case_tests: one proposal. id: as the Runtime has it, which sends the same one again when an answer got lost. runtime_id, runtime: where
-- it comes from; the name stays when the Runtime is removed. package, version, digest: the release with which the case ran. test: the file, up
-- to the size that a file of a package can have. It is kept after somebody has declined it, because they can take it over after all.
-- path, project_version: where the test stands since somebody took it over.
--
-- Tenant convention: org_id, row-level security enabled and forced, the org_isolation, platform_roles, backup_read, guest_limit and
-- project_access policies, keys starting with org_id. Expand only: one new table.
create table studio_case_tests (
  org_id uuid not null references organizations(id) on delete cascade,
  id uuid not null,
  project_id uuid not null,
  runtime_id uuid,
  runtime text not null check (length(runtime) between 1 and 200),
  package text not null check (package ~ '^[a-z0-9][a-z0-9-]{0,99}$'),
  version text not null check (length(version) between 1 and 300),
  digest text not null check (digest ~ '^[0-9a-f]{64}$'),
  title text not null check (length(title) between 1 and 500),
  test text not null check (octet_length(test) between 1 and 1048576),
  came_at timestamptz not null,
  state text not null default 'open' check (state in ('open', 'taken', 'declined')),
  decided_by uuid references users(id) on delete set null,
  decided_at timestamptz,
  path text check (length(path) between 1 and 255),
  project_version integer check (project_version between 1 and 5000),
  primary key (org_id, id),
  foreign key (org_id, project_id) references studio_projects (org_id, id) on delete cascade,
  foreign key (org_id, runtime_id) references studio_runtimes (org_id, id) on delete set null (runtime_id),
  check ((state = 'open') = (decided_at is null)),
  check (state <> 'open' or decided_by is null),
  check ((state = 'taken') = (path is not null)),
  check ((path is null) = (project_version is null))
);
create index studio_case_tests_project on studio_case_tests (org_id, project_id, state, came_at desc, id desc);
create index studio_case_tests_runtime on studio_case_tests (org_id, runtime_id) where runtime_id is not null;
create index studio_case_tests_decided_by on studio_case_tests (decided_by) where decided_by is not null;
alter table studio_case_tests enable row level security;
alter table studio_case_tests force row level security;
create policy org_isolation on studio_case_tests
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on studio_case_tests as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on studio_case_tests as permissive for select to nexgile_backup using (true);
create policy guest_limit on studio_case_tests as restrictive for select to nexgile_app using ((select public.guest_open()));
create policy project_access on studio_case_tests as restrictive for select to nexgile_app
  using ((select public.studio_projects_open()) or project_id not in (select public.studio_projects_shut()));

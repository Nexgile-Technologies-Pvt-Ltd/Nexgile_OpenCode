-- OLD-1 (#1946): the old systems of a project, each a group of its repositories, on one page with the seven steps from code to
-- rules that experts trust (apps/platform-api/src/specs/old-system, docs/specs/old-systems.md).
--
-- old_systems: a group with a name. handbook_id: the comparison with the documents of before (old_spec_plans) that its step
-- "Compare" shows. auto_budget_usd: what the steps that start by themselves may cost since auto_at, as auto_by said; null:
-- every step waits for a person. auto_total_usd: what all steps had cost when that was looked at last, auto_spent_usd: what
-- they cost since auto_at; a sorting that is deleted later takes nothing away from it. auto_error: why nothing starts any more.
--
-- old_system_repositories: the repositories of a system; one is in one system at most.
--
-- code_sort_files: what a file of code is in an old system, as it was read: its language (empty: nothing says it; null: read
-- before this migration, and read again with the next change), whether it is a program or a job of a mainframe, and its lines of code.
--
-- Tenant convention: org_id, row-level security enabled and forced, the org_isolation, platform_roles, backup_read and
-- area_limit policies, indexes starting with org_id. Everything goes with the project, and a repository's with its connection.
-- Expand only.
create table old_systems (
  id uuid primary key,
  org_id uuid not null,
  project_id uuid not null,
  name text not null check (char_length(name) between 1 and 120),
  handbook_id uuid,
  auto_budget_usd numeric(12, 2) check (auto_budget_usd > 0),
  auto_total_usd numeric(14, 6) not null default 0 check (auto_total_usd >= 0),
  auto_spent_usd numeric(14, 6) not null default 0 check (auto_spent_usd >= 0),
  auto_by uuid references users (id) on delete set null,
  auto_at timestamptz,
  auto_error text check (auto_error in ('budget', 'not_allowed', 'agent_unavailable')),
  created_by uuid references users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check ((auto_at is null) = (auto_budget_usd is null)),
  check (auto_budget_usd is not null or auto_error is null),
  unique (org_id, id),
  foreign key (org_id, project_id) references spec_projects (org_id, id) on delete cascade,
  foreign key (org_id, handbook_id) references old_spec_plans (org_id, id) on delete set null (handbook_id)
);
create index old_systems_project_idx on old_systems (org_id, project_id);
create index old_systems_handbook_idx on old_systems (org_id, handbook_id) where handbook_id is not null;
create index old_systems_auto_by_idx on old_systems (auto_by) where auto_by is not null;
create index old_systems_created_by_idx on old_systems (created_by) where created_by is not null;
alter table old_systems enable row level security;
alter table old_systems force row level security;
create policy org_isolation on old_systems
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on old_systems as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on old_systems as permissive for select to nexgile_backup using (true);
create policy area_limit on old_systems as restrictive for select to nexgile_app using ((select public.area_open())
  or project_id <> all ((select array(select public.area_projects()))::uuid[]));

create table old_system_repositories (
  id uuid primary key,
  org_id uuid not null,
  project_id uuid not null,
  system_id uuid not null,
  repository_id uuid not null,
  created_at timestamptz not null default now(),
  unique (org_id, id),
  unique (org_id, repository_id),
  foreign key (org_id, project_id) references spec_projects (org_id, id) on delete cascade,
  foreign key (org_id, system_id) references old_systems (org_id, id) on delete cascade,
  foreign key (org_id, repository_id) references spec_project_repositories (org_id, id) on delete cascade
);
create index old_system_repositories_system_idx on old_system_repositories (org_id, system_id);
create index old_system_repositories_project_idx on old_system_repositories (org_id, project_id);
alter table old_system_repositories enable row level security;
alter table old_system_repositories force row level security;
create policy org_isolation on old_system_repositories
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on old_system_repositories as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on old_system_repositories as permissive for select to nexgile_backup using (true);
create policy area_limit on old_system_repositories as restrictive for select to nexgile_app using ((select public.area_open())
  or project_id <> all ((select array(select public.area_projects()))::uuid[]));

alter table code_sort_files
  add column language text check (char_length(language) <= 60),
  add column unit text check (unit in ('program', 'job')),
  add column code_lines integer check (code_lines >= 0);

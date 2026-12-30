-- BLD-8 (#2207): branches of a project (apps/platform-api/src/studio/branches/, docs/agents/branches.md).
--
-- studio_projects.branch_of, branch_name: a branch is a project of its own below the main one, so its versions, tests, tries, chats, locks and its place in
-- Git are its own, and everything that is about one project works for it. `branch_of` is the project itself for no row: null says that a row is the main
-- branch, as every project of before is. No list and no count of projects has a branch in it. `branch_name` is null for a project that has never had a
-- second branch.
--
-- studio_branches: what is known about each branch beside that; also for the main one, once there is a second.
--   made_from, made_from_name, made_from_version: the branch and the version from which it was made. The name stays when that branch is gone.
--   main_version: up to this version of the main branch everything is in this one. What came after it is how far it is behind.
--   own_version: up to this version of this branch everything is in the main one. ahead_before: how many versions of other branches it had when it was made that
--   the main one does not have. What came after own_version, and those, are how far it is ahead.
--   is_protected: only who may release changes it. may_release: a release for the real work can come from it; at first only from the main one.
--
-- What a person may do in a project holds for all of its branches: studio_project_rights gives a branch the rights of its main one, and a trigger keeps who sees
-- it, its unit, its title and its description the same.
--
-- studio_versions.kept_for has one more reason. `branch`: a branch was made from it, or has everything up to it. What two branches have in common is found with it.
--
-- Tenant convention: org_id, row-level security enabled and forced, the org_isolation, platform_roles, backup_read, guest_limit and project_access policies.
-- Expand only: a table, columns without a value, a trigger and functions. The code of the release before makes no branches. The indexes are 0579.
alter table studio_projects add column branch_of uuid;
alter table studio_projects add column branch_name text;
alter table studio_projects add constraint studio_projects_branch_name_check check (octet_length(branch_name) between 1 and 244 and (branch_of is null or branch_name is not null)) not valid;
alter table studio_projects validate constraint studio_projects_branch_name_check;
alter table studio_projects add constraint studio_projects_branch_of_fkey foreign key (org_id, branch_of) references studio_projects (org_id, id) on delete cascade not valid;
alter table studio_projects validate constraint studio_projects_branch_of_fkey;

alter table studio_versions drop constraint studio_versions_kept_for_check;
alter table studio_versions add constraint studio_versions_kept_for_check check (kept_for <@ array['comparison', 'step', 'pull_request', 'words', 'period', 'entry', 'branch']) not valid;
alter table studio_versions validate constraint studio_versions_kept_for_check;

create table studio_branches (
  org_id uuid not null references organizations(id) on delete cascade,
  project_id uuid not null,
  made_from uuid,
  made_from_name text check (octet_length(made_from_name) between 1 and 244),
  made_from_version integer check (made_from_version >= 1),
  main_version integer not null default 0 check (main_version >= 0),
  own_version integer not null default 0 check (own_version >= 0),
  ahead_before integer not null default 0 check (ahead_before >= 0),
  is_protected boolean not null default false,
  may_release boolean not null default false,
  made_by uuid references users(id) on delete set null,
  made_at timestamptz not null,
  primary key (org_id, project_id),
  foreign key (org_id, project_id) references studio_projects (org_id, id) on delete cascade,
  foreign key (org_id, made_from) references studio_projects (org_id, id) on delete set null (made_from)
);
create index studio_branches_made_from_idx on studio_branches (org_id, made_from) where made_from is not null;
create index studio_branches_made_by_idx on studio_branches (made_by) where made_by is not null;

alter table studio_branches enable row level security;
alter table studio_branches force row level security;
create policy org_isolation on studio_branches using (org_id = nullif(current_setting('app.org_id', true), '')::uuid) with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on studio_branches as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on studio_branches as permissive for select to nexgile_backup using (true);
create policy guest_limit on studio_branches as restrictive for select to nexgile_app using ((select public.guest_open()));
create policy project_access on studio_branches as restrictive for select to nexgile_app using ((select public.studio_projects_open()) or project_id not in (select public.studio_projects_shut()));

-- The project whose members page, unit and title count for this one: the main branch, or itself.
create function studio_main_project(p_project uuid) returns uuid
language sql stable parallel safe security definer set search_path = pg_catalog, public as $$
  select coalesce(p.branch_of, p.id) from public.studio_projects p where p.org_id = nullif(current_setting('app.org_id', true), '')::uuid and p.id = p_project
$$;
revoke all on function studio_main_project(uuid) from public;
grant execute on function studio_main_project(uuid) to nexgile_app;

-- As 0476 has it, and a branch has the rights of its main one.
create or replace function studio_project_rights(p_org uuid, p_user uuid) returns table (project_id uuid, may smallint)
language sql stable parallel safe security definer set search_path = pg_catalog, public rows 100 as $$
  with named as (
    select p.project_id, case p.may when 'look' then 1 when 'change' then 2 when 'release' then 3 else 4 end as may from public.studio_project_people p where p.org_id = p_org and p.user_id = p_user
    union all
    select p.project_id, case p.may when 'look' then 1 when 'change' then 2 when 'release' then 3 else 4 end from public.org_group_members m
      join public.studio_project_people p on p.org_id = m.org_id and p.group_id = m.group_id
    where m.org_id = p_org and m.user_id = p_user
    union all
    select p.project_id, case p.may when 'look' then 1 when 'change' then 2 when 'release' then 3 else 4 end from public.org_directory_people d
      join public.org_directory_members m on m.org_id = d.org_id and m.person_id = d.id
      join public.studio_project_people p on p.org_id = m.org_id and p.directory_group_id = m.group_id
    where d.org_id = p_org and d.user_id = p_user and d.active
  )
  select r.project_id, max(r.may)::smallint
  from (
    select n.project_id, n.may from named n
    union all
    select b.id, n.may from named n join public.studio_projects b on b.org_id = p_org and b.branch_of = n.project_id
    union all
    select p.id, u.may from public.org_unit_rights(p_org, p_user) u join public.studio_projects p on p.org_id = p_org and p.unit_id = u.unit_id
    where p.access = 'everyone'
  ) r group by r.project_id
$$;

create function studio_branches_follow() returns trigger
language plpgsql security definer set search_path = pg_catalog, public as $$
begin
  update public.studio_projects set access = new.access, unit_id = new.unit_id, title = new.title, description = new.description where org_id = new.org_id and branch_of = new.id;
  return null;
end
$$;
revoke all on function studio_branches_follow() from public;
create trigger studio_branches_follow after update of access, unit_id, title, description on studio_projects for each row
  when (new.branch_of is null and (old.access, old.unit_id, old.title, old.description) is distinct from (new.access, new.unit_id, new.title, new.description)) execute function studio_branches_follow();

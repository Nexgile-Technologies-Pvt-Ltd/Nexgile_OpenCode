-- ORG-3 (#2055): units inside an organisation (apps/platform-api/src/studio/units/, docs/agents/units.md).
--
-- org_units: a tree of at most four levels. `path` holds the ids from the unit at the top down to the unit itself, so that everything above and
-- below is found without walking. Whoever moves a unit writes the paths of all below it in the same transaction, one after the other in an
-- organisation. Names are different beside one another. A unit goes only when nothing belongs to it any more: a foreign key without an action, so
-- that nothing of it can be seen by everybody by accident.
--
-- org_unit_people: what a person, a group made here or a group of the directory may do in a unit and in all below it: `look`, `change`, `release`
-- as on a project (0445), `people` (looks, and looks after the people and the budget) or `manage` (all of it). It never gives more than the
-- role in the organisation does. Whoever has a place in a unit also sees what belongs to the units above it, as everybody sees what belongs to the
-- whole organisation. The row of a person hangs on their membership.
--
-- studio_projects.unit_id, studio_runtimes.unit_id, studio_texts.unit_id, studio_store_entries.unit_id: what belongs to a unit. Null: to the whole
-- organisation, as everything before. A project with `access` = `people` is still for its own people only; one for everybody is for everybody in the unit.
--
-- The rule in the database is the one of 0445: what belongs to a unit that the reader does not see is not there for them, and what hangs on it
-- neither. Owners and Admins see all units. A service token acts for nobody and sees what belongs to the whole organisation.
--
-- Tenant convention: org_id, row-level security enabled and forced, the org_isolation, platform_roles, backup_read and guest_limit policies.
-- Expand only: new tables, columns without a value, functions and policies. The indexes of the new columns are 0477.
create table org_units (
  id uuid primary key,
  org_id uuid not null references organizations(id) on delete cascade,
  parent_id uuid,
  path uuid[] not null,
  name citext not null check (length(name::text) between 1 and 200),
  created_by uuid references users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (org_id, id),
  check (cardinality(path) between 1 and 4),
  check (path[cardinality(path)] = id and path[cardinality(path) - 1] is not distinct from parent_id),
  foreign key (org_id, parent_id) references org_units (org_id, id)
);
create unique index org_units_name_idx on org_units (org_id, coalesce(parent_id, org_id), name);
create index org_units_parent_idx on org_units (org_id, parent_id) where parent_id is not null;
create index org_units_created_by_idx on org_units (created_by) where created_by is not null;

create table org_unit_people (
  id uuid primary key,
  org_id uuid not null references organizations(id) on delete cascade,
  unit_id uuid not null,
  user_id uuid,
  group_id uuid,
  directory_group_id uuid,
  may text not null check (may in ('look', 'change', 'release', 'people', 'manage')),
  added_by uuid references users(id) on delete set null,
  added_at timestamptz not null default now(),
  check (num_nonnulls(user_id, group_id, directory_group_id) = 1),
  foreign key (org_id, unit_id) references org_units (org_id, id) on delete cascade,
  foreign key (org_id, user_id) references memberships (org_id, user_id) on delete cascade,
  foreign key (org_id, group_id) references org_groups (org_id, id) on delete cascade,
  foreign key (org_id, directory_group_id) references org_directory_groups (org_id, id) on delete cascade
);
create unique index org_unit_people_unit_idx on org_unit_people (org_id, unit_id, coalesce(user_id, group_id, directory_group_id));
create index org_unit_people_user_idx on org_unit_people (org_id, user_id) where user_id is not null;
create index org_unit_people_group_idx on org_unit_people (org_id, group_id) where group_id is not null;
create index org_unit_people_directory_idx on org_unit_people (org_id, directory_group_id) where directory_group_id is not null;
create index org_unit_people_added_by_idx on org_unit_people (added_by) where added_by is not null;

alter table studio_projects add column unit_id uuid;
alter table studio_runtimes add column unit_id uuid;
alter table studio_texts add column unit_id uuid;
alter table studio_store_entries add column unit_id uuid;
alter table studio_projects add constraint studio_projects_unit_fkey foreign key (org_id, unit_id) references org_units (org_id, id) not valid;
alter table studio_projects validate constraint studio_projects_unit_fkey;
alter table studio_runtimes add constraint studio_runtimes_unit_fkey foreign key (org_id, unit_id) references org_units (org_id, id) not valid;
alter table studio_runtimes validate constraint studio_runtimes_unit_fkey;
alter table studio_texts add constraint studio_texts_unit_fkey foreign key (org_id, unit_id) references org_units (org_id, id) not valid;
alter table studio_texts validate constraint studio_texts_unit_fkey;
alter table studio_store_entries add constraint studio_store_entries_unit_fkey foreign key (org_id, unit_id) references org_units (org_id, id) not valid;
alter table studio_store_entries validate constraint studio_store_entries_unit_fkey;

do $$
declare t text;
begin
  foreach t in array array['org_units', 'org_unit_people'] loop
    execute format('alter table %I enable row level security', t);
    execute format('alter table %I force row level security', t);
    execute format('create policy org_isolation on %I using (org_id = nullif(current_setting(''app.org_id'', true), '''')::uuid) with check (org_id = nullif(current_setting(''app.org_id'', true), '''')::uuid)', t);
    execute format('create policy platform_roles on %I as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true)', t);
    execute format('create policy backup_read on %I as permissive for select to nexgile_backup using (true)', t);
    execute format('create policy guest_limit on %I as restrictive for select to nexgile_app using ((select public.guest_open()))', t);
  end loop;
end $$;

-- What a person may do in each unit that they see. `may`: the right on its projects, 1 look, 2 change, 3 release, 4 manage. `runs`: what they
-- look after, 0 nothing, 1 its people and budget, 2 all of it: nothing for somebody whose role only lets them look. A place in a unit holds for
-- all below; of those above it lets them look.
create function org_unit_rights(p_org uuid, p_user uuid) returns table (unit_id uuid, may smallint, runs smallint)
language sql stable parallel safe security definer set search_path = pg_catalog, public rows 100 as $$
  with entries as (
    select e.unit_id, e.may from public.org_unit_people e where e.org_id = p_org and e.user_id = p_user
    union all
    select e.unit_id, e.may from public.org_group_members m join public.org_unit_people e on e.org_id = m.org_id and e.group_id = m.group_id
    where m.org_id = p_org and m.user_id = p_user
    union all
    select e.unit_id, e.may from public.org_directory_people d
      join public.org_directory_members m on m.org_id = d.org_id and m.person_id = d.id
      join public.org_unit_people e on e.org_id = m.org_id and e.directory_group_id = m.group_id
    where d.org_id = p_org and d.user_id = p_user and d.active
  )
  select r.id, max(r.may)::smallint, max(r.runs)::smallint from (
    select u.id, 4 as may, 2 as runs from public.org_units u
    where u.org_id = p_org and exists (select 1 from public.memberships b where b.org_id = p_org and b.user_id = p_user and b.role in ('owner', 'admin') and (b.ends_at is null or b.ends_at > now()))
    union all
    select u.id, case e.may when 'change' then 2 when 'release' then 3 when 'manage' then 4 else 1 end,
      case when e.may not in ('people', 'manage') or not exists (select 1 from public.memberships b where b.org_id = p_org and b.user_id = p_user and b.role in ('owner', 'admin', 'editor')) then 0 when e.may = 'people' then 1 else 2 end
    from entries e join public.org_units u on u.org_id = p_org and e.unit_id = any (u.path)
    union all
    select above.id, 1, 0 from entries e join public.org_units u on u.org_id = p_org and u.id = e.unit_id cross join lateral unnest(u.path) as above(id)
  ) r group by r.id
$$;

-- The people who have at least this right on the projects of a unit that are for everybody, beside Owners and Admins. For lists of those who may approve something.
create function org_unit_reached_by(p_org uuid, p_unit uuid, p_least smallint) returns setof uuid
language sql stable parallel safe security definer set search_path = pg_catalog, public rows 100 as $$
  with entries as (
    select e.user_id, e.group_id, e.directory_group_id from public.org_units u join public.org_unit_people e on e.org_id = u.org_id
      and ((e.unit_id = any (u.path) and case e.may when 'change' then 2 when 'release' then 3 when 'manage' then 4 else 1 end >= p_least)
        or (p_least <= 1 and e.unit_id in (select below.id from public.org_units below where below.org_id = p_org and p_unit = any (below.path))))
    where u.org_id = p_org and u.id = p_unit
  )
  select e.user_id from entries e where e.user_id is not null
  union select m.user_id from entries e join public.org_group_members m on m.org_id = p_org and m.group_id = e.group_id
  union select d.user_id from entries e join public.org_directory_members m on m.org_id = p_org and m.group_id = e.directory_group_id
    join public.org_directory_people d on d.org_id = p_org and d.id = m.person_id and d.active and d.user_id is not null
$$;

-- The units that are not there for the reader of this transaction, and whether there is none.
create function org_units_shut() returns setof uuid
language sql stable parallel safe security definer set search_path = pg_catalog, public cost 1 rows 100 as $$
  select u.id from public.org_units u
  where u.org_id = nullif(current_setting('app.org_id', true), '')::uuid and public.studio_reader() is not null
    and (current_setting('app.service_token', true) = 'on' or u.id not in (select r.unit_id from public.org_unit_rights(nullif(current_setting('app.org_id', true), '')::uuid, public.studio_reader()) r))
$$;
create function org_units_open() returns boolean
language plpgsql stable parallel safe security definer set search_path = pg_catalog, public cost 1 as $$
begin
  if public.studio_reader() is null then return true; end if;
  if not exists (select 1 from public.org_units u where u.org_id = nullif(current_setting('app.org_id', true), '')::uuid) then return true; end if;
  return not exists (select 1 from public.org_units_shut());
end
$$;

-- The functions of 0445 with the units: a project for everybody in a unit is for those who see the unit, with the right that they have there.
create or replace function studio_project_rights(p_org uuid, p_user uuid) returns table (project_id uuid, may smallint)
language sql stable parallel safe security definer set search_path = pg_catalog, public rows 100 as $$
  select r.project_id, max(r.may)::smallint
  from (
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
    union all
    select p.id, u.may from public.org_unit_rights(p_org, p_user) u join public.studio_projects p on p.org_id = p_org and p.unit_id = u.unit_id
    where p.access = 'everyone'
  ) r group by r.project_id
$$;

-- As 0445 has it, for the code of the release before: a project of a unit that is shut to the person is not there.
create or replace function studio_project_right(p_project uuid, p_user uuid) returns table (access text, may smallint)
language sql stable parallel safe security definer set search_path = pg_catalog, public rows 1 as $$
  select case when p.unit_id is null then p.access else 'people' end, r.may from public.studio_projects p left join public.studio_project_rights(p.org_id, p_user) r on r.project_id = p.id
  where p.org_id = nullif(current_setting('app.org_id', true), '')::uuid and p.id = p_project
$$;

-- One project of the organisation of the transaction for one person. `in_unit`: only those who see the unit see it. No row: there is no such project.
create function studio_project_grant(p_project uuid, p_user uuid) returns table (access text, in_unit boolean, may smallint)
language sql stable parallel safe security definer set search_path = pg_catalog, public rows 1 as $$
  select p.access, p.unit_id is not null, r.may from public.studio_projects p left join public.studio_project_rights(p.org_id, p_user) r on r.project_id = p.id
  where p.org_id = nullif(current_setting('app.org_id', true), '')::uuid and p.id = p_project
$$;

create or replace function studio_project_shut_to(p_org uuid, p_project text, p_user uuid) returns boolean
language sql stable parallel safe security definer set search_path = pg_catalog, public as $$
  select exists (
    select 1 from public.studio_projects p where p.org_id = p_org and p.id::text = p_project and (p.access = 'people' or p.unit_id is not null)
      and p.id not in (select r.project_id from public.studio_project_rights(p_org, p_user) r))
$$;

create or replace function studio_projects_shut() returns setof uuid
language sql stable parallel safe security definer set search_path = pg_catalog, public cost 1 rows 100 as $$
  select p.id from public.studio_projects p
  where p.org_id = nullif(current_setting('app.org_id', true), '')::uuid and (p.access = 'people' or p.unit_id is not null) and public.studio_reader() is not null
    and (current_setting('app.service_token', true) = 'on' or p.id not in (select r.project_id from public.studio_project_rights(nullif(current_setting('app.org_id', true), '')::uuid, public.studio_reader()) r))
$$;

create or replace function studio_projects_open() returns boolean
language plpgsql stable parallel safe security definer set search_path = pg_catalog, public cost 1 as $$
begin
  if public.studio_reader() is null then return true; end if;
  if not exists (select 1 from public.studio_projects p where p.org_id = nullif(current_setting('app.org_id', true), '')::uuid and (p.access = 'people' or p.unit_id is not null)) then return true; end if;
  return not exists (select 1 from public.studio_projects_shut());
end
$$;

-- What the reader must not hear of from the numbers of a Runtime: the digests and the names of packages that only releases of projects have that are shut to them.
create function studio_releases_shut() returns table (digests text[], packages text[])
language sql stable parallel safe security definer set search_path = pg_catalog, public rows 1 as $$
  with shut as materialized (select id from public.studio_projects_shut() s(id)),
    whole as (
      select r.digest, r.package, case when r.project_id is null then not r.was_private or public.studio_reader() is null else not exists (select 1 from shut where shut.id = r.project_id) end as seen
      from public.studio_releases r where r.org_id = nullif(current_setting('app.org_id', true), '')::uuid and r.state in ('published', 'taken_back')),
    marked as (select w.digest, w.package, bool_or(w.seen) over (partition by w.digest) as digest_seen, bool_or(w.seen) over (partition by w.package) as package_seen from whole w)
  select coalesce(array_agg(distinct m.digest) filter (where not m.digest_seen), '{}'), coalesce(array_agg(distinct m.package) filter (where not m.package_seen), '{}') from marked m
$$;

do $$
declare f text;
begin
  foreach f in array array['org_unit_rights(uuid, uuid)', 'org_unit_reached_by(uuid, uuid, smallint)', 'org_units_shut()', 'org_units_open()', 'studio_project_grant(uuid, uuid)', 'studio_releases_shut()'] loop
    execute format('revoke all on function %s from public', f);
    execute format('grant execute on function %s to nexgile_app', f);
  end loop;
end $$;

alter policy project_access on studio_projects
  using ((access = 'everyone' and unit_id is null) or (select public.studio_projects_open()) or id not in (select public.studio_projects_shut()));

create policy unit_access on org_units as restrictive for select to nexgile_app using ((select public.org_units_open()) or id not in (select public.org_units_shut()));
create policy unit_access on org_unit_people as restrictive for select to nexgile_app using ((select public.org_units_open()) or unit_id not in (select public.org_units_shut()));
do $$
declare r record;
begin
  for r in select unnest(array['studio_runtimes', 'studio_texts', 'studio_store_entries']) as name loop
    execute format('create policy unit_access on %I as restrictive for select to nexgile_app using (unit_id is null or (select public.org_units_open()) or unit_id not in (select public.org_units_shut()))', r.name);
  end loop;
  -- What hangs on one of those is shown with it.
  for r in select * from (values
    ('studio_runtime_numbers', 'studio_runtimes', 'runtime_id'),
    ('studio_runtime_agent_numbers', 'studio_runtimes', 'runtime_id'),
    ('studio_runtime_agents', 'studio_runtimes', 'runtime_id'),
    ('studio_text_versions', 'studio_texts', 'text_id'),
    ('studio_text_uses', 'studio_texts', 'text_id'),
    ('studio_store_versions', 'studio_store_entries', 'entry_id')
  ) v(name, parent, link) loop
    execute format('create policy unit_access on %I as restrictive for select to nexgile_app using ((select public.org_units_open()) or exists (select 1 from public.%I parent where parent.org_id = %I.org_id and parent.id = %I.%I))',
      r.name, r.parent, r.name, r.name, r.link);
  end loop;
end $$;

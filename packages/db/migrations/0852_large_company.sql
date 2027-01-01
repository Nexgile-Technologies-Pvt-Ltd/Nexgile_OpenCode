-- END-5 (#2215): who may do what, answered sooner, for a company with thousands of people and projects.
--
-- PostgreSQL plans a function of the language SQL anew in each statement that calls it, and with it every function that it calls itself. Who sees which project of Studio is such a chain of
-- four, and the policies ask it twice for each table of each statement: somebody in a company with 3,200 projects waited 9 ms for it before the first row, 20 to 50 times for one page. A
-- function in PL/pgSQL keeps its plans for as long as the connection lives. So each function here asks what it asked before, word for word, and keeps the plan; where a setting of the
-- transaction decides alone, it does not ask at all. Nobody sees or may do more or less than before.
--
-- Expand only: one new function, three new indexes, and the same answers from the other functions. No table is changed.

-- The own roles that a person has in an organisation, by themselves or through a group, each once (0665).
create or replace function own_roles_of(p_org uuid, p_user uuid) returns setof uuid
language plpgsql stable parallel safe security definer set search_path = pg_catalog, public rows 5 as $$
begin
  if not public.own_roles_on(p_org) then return; end if;
  return query
    select g.role_id from public.org_role_grants g where g.org_id = p_org and g.user_id = p_user
    union
    select g.role_id from public.org_group_members m join public.org_role_grants g on g.org_id = m.org_id and g.group_id = m.group_id
    where m.org_id = p_org and m.user_id = p_user
    union
    select g.role_id from public.org_directory_people d
      join public.org_directory_members m on m.org_id = d.org_id and m.person_id = d.id
      join public.org_role_grants g on g.org_id = m.org_id and g.directory_group_id = m.group_id
    where d.org_id = p_org and d.user_id = p_user and d.active;
end
$$;

-- The rights of these roles together: null for somebody without an own role, and an empty list for one whose own roles hold none (0665).
create or replace function own_rights(p_org uuid, p_user uuid) returns text[]
language plpgsql stable parallel safe security definer set search_path = pg_catalog, public as $$
begin
  if not public.own_roles_on(p_org) then return null; end if;
  return (
    select case when count(o.id) > 0 then coalesce(array_agg(distinct r.name order by r.name) filter (where r.name is not null), '{}') end
    from public.own_roles_of(p_org, p_user) h (id) join public.org_roles o on o.org_id = p_org and o.id = h.id left join lateral unnest(o.rights) as r (name) on true);
end
$$;

-- Whether a person has one of these rights through an own role (0665).
create or replace function own_right_held(p_org uuid, p_user uuid, p_rights text[]) returns boolean
language plpgsql stable parallel safe security definer set search_path = pg_catalog, public as $$
begin
  if not public.own_roles_on(p_org) then return false; end if;
  return exists (select 1 from public.own_roles_of(p_org, p_user) h (id) join public.org_roles o on o.org_id = p_org and o.id = h.id where o.rights && p_rights);
end
$$;

-- `own_rights` of everybody at once, for a statement over all the people of an organisation: the id of each person with an own role, and the rights of these roles together. Whoever is not in
-- it has none. Asked for each person by itself, it took 4 seconds of an organisation with 10,000 people.
create function own_rights_by_person(p_org uuid) returns jsonb
language sql stable parallel safe security definer set search_path = pg_catalog, public as $$
  select coalesce(jsonb_object_agg(p.user_id, p.rights), '{}') from (
    select h.user_id, coalesce(array_agg(distinct r.name order by r.name) filter (where r.name is not null), '{}') as rights
    from (
      select g.user_id, g.role_id from public.org_role_grants g where public.own_roles_on(p_org) and g.org_id = p_org and g.user_id is not null
      union
      select m.user_id, g.role_id from public.org_role_grants g join public.org_group_members m on m.org_id = g.org_id and m.group_id = g.group_id
      where public.own_roles_on(p_org) and g.org_id = p_org
      union
      select d.user_id, g.role_id from public.org_role_grants g join public.org_directory_members m on m.org_id = g.org_id and m.group_id = g.directory_group_id
        join public.org_directory_people d on d.org_id = m.org_id and d.id = m.person_id
      where public.own_roles_on(p_org) and g.org_id = p_org and d.user_id is not null and d.active
    ) h join public.org_roles o on o.org_id = p_org and o.id = h.role_id left join lateral unnest(o.rights) as r (name) on true
    group by h.user_id
  ) p
$$;
revoke all on function own_rights_by_person(uuid) from public;
grant execute on function own_rights_by_person(uuid) to nexgile_app, nexgile_system;

-- Which units of an organisation a person sees, and what they may do there (0665).
create or replace function org_unit_rights(p_org uuid, p_user uuid) returns table (unit_id uuid, may smallint, runs smallint)
language plpgsql stable parallel safe security definer set search_path = pg_catalog, public rows 100 as $$
#variable_conflict use_column
begin
  return query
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
  ), who as materialized (
    select b.role in ('owner', 'admin') or public.own_right_held(p_org, p_user, '{studio.people.manage}') as runs_all,
      b.role in ('owner', 'admin', 'editor') or public.own_right_held(p_org, p_user, '{studio.build}') as builds, b.ends_at is null or b.ends_at > now() as is_here
    from public.memberships b where b.org_id = p_org and b.user_id = p_user
  )
  select r.id, max(r.may)::smallint, max(r.runs)::smallint from (
    select u.id, 4 as may, 2 as runs from public.org_units u
    where u.org_id = p_org and exists (select 1 from who where who.runs_all and who.is_here)
    union all
    select u.id, case e.may when 'change' then 2 when 'release' then 3 when 'manage' then 4 else 1 end,
      case when e.may not in ('people', 'manage') or not exists (select 1 from who where who.builds) then 0 when e.may = 'people' then 1 else 2 end
    from entries e join public.org_units u on u.org_id = p_org and e.unit_id = any (u.path)
    union all
    select above.id, 1, 0 from entries e join public.org_units u on u.org_id = p_org and u.id = e.unit_id cross join lateral unnest(u.path) as above(id)
  ) r group by r.id;
end
$$;

-- Which projects of Studio a person has a right on, and which (0578).
create or replace function studio_project_rights(p_org uuid, p_user uuid) returns table (project_id uuid, may smallint)
language plpgsql stable parallel safe security definer set search_path = pg_catalog, public rows 100 as $$
#variable_conflict use_column
begin
  return query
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
  ) r group by r.project_id;
end
$$;

-- One project of the organisation of the transaction for one person (0476). No row: there is no such project.
create or replace function studio_project_grant(p_project uuid, p_user uuid) returns table (access text, in_unit boolean, may smallint)
language plpgsql stable parallel safe security definer set search_path = pg_catalog, public rows 1 as $$
#variable_conflict use_column
begin
  return query
    select p.access, p.unit_id is not null, r.may from public.studio_projects p left join public.studio_project_rights(p.org_id, p_user) r on r.project_id = p.id
    where p.org_id = nullif(current_setting('app.org_id', true), '')::uuid and p.id = p_project;
end
$$;

-- The projects that are not there for the reader of this transaction, and whether there is none (0445, 0476).
create or replace function studio_projects_shut() returns setof uuid
language plpgsql stable parallel safe security definer set search_path = pg_catalog, public cost 1 rows 100 as $$
declare
  v_org uuid := nullif(current_setting('app.org_id', true), '')::uuid;
  v_reader uuid := public.studio_reader();
begin
  if v_reader is null then return; end if;
  if current_setting('app.service_token', true) = 'on' then
    return query select p.id from public.studio_projects p where p.org_id = v_org and (p.access = 'people' or p.unit_id is not null);
  else
    return query select p.id from public.studio_projects p where p.org_id = v_org and (p.access = 'people' or p.unit_id is not null)
      and p.id not in (select r.project_id from public.studio_project_rights(v_org, v_reader) r);
  end if;
end
$$;
create or replace function studio_projects_open() returns boolean
language plpgsql stable parallel safe security definer set search_path = pg_catalog, public cost 1 as $$
declare
  v_org uuid := nullif(current_setting('app.org_id', true), '')::uuid;
  v_reader uuid := public.studio_reader();
begin
  if v_reader is null then return true; end if;
  if not exists (select 1 from public.studio_projects p where p.org_id = v_org and (p.access = 'people' or p.unit_id is not null)) then return true; end if;
  if current_setting('app.service_token', true) = 'on' then return false; end if;
  -- the first one that is shut is enough
  return not exists (
    select 1 from public.studio_projects p where p.org_id = v_org and (p.access = 'people' or p.unit_id is not null)
      and p.id not in (select r.project_id from public.studio_project_rights(v_org, v_reader) r));
end
$$;

-- The same for the units (0476).
create or replace function org_units_shut() returns setof uuid
language plpgsql stable parallel safe security definer set search_path = pg_catalog, public cost 1 rows 100 as $$
declare
  v_org uuid := nullif(current_setting('app.org_id', true), '')::uuid;
  v_reader uuid := public.studio_reader();
begin
  if v_reader is null then return; end if;
  if current_setting('app.service_token', true) = 'on' then
    return query select u.id from public.org_units u where u.org_id = v_org;
  else
    return query select u.id from public.org_units u where u.org_id = v_org and u.id not in (select r.unit_id from public.org_unit_rights(v_org, v_reader) r);
  end if;
end
$$;

-- The chats with the Assistant of Studio that somebody has, in every project: the start page asks for them, and read all chats of everybody for it.
create index studio_chats_person on studio_chats (org_id, user_id);

-- The workspaces that have a machine, or are about to get one. Whoever starts one counts them while the organisation's own lock is held, and read every
-- workspace that was ever made for it. The condition stands in these words in `HAS_MACHINE` (modules/runners/has-machine.ts).
create index workspaces_with_machine on workspaces (org_id)
  where state <> 'deleted' and (state in ('provisioning', 'starting', 'running', 'stopping', 'deleting') or desired_state = 'running');

-- The machines that read an organisation's code for the search. They are one or two, and were looked for among every workspace that was ever made.
create index workspaces_code_index on workspaces (org_id, created_at, id) where kind = 'code_index' and desired_state <> 'deleted' and state <> 'deleted';

-- CTL-3 (#2383): roles that an organisation puts together itself (apps/platform-api/src/authz/own-roles.ts, docs/cloud/roles.md).
--
-- org_roles: a role of the organisation: its name, what it is for, and its rights, by the names of packages/platform-client/src/schemas/rights.ts.
--   made_from: the name of the role that it was taken from. known: every right that there was when it was saved last: one that is not in it came
--   later, is off, and is shown as new. version goes up with each change, so that two people do not overwrite each other.
-- org_role_grants: who has the role: a person, a group that was made here, a group of the company's directory, or a service token. The row of a person
--   hangs on their membership, so it goes when they leave.
--
-- Own roles only add to the role in memberships.role, which stays as it is: code that does not know of them gives no more than that role.
-- They count only where the operator's switch cloud.own_roles is on: the transaction says so (app.own_roles: the organisations with it, one after another
-- with commas between), and without it the functions below answer that nobody has any.
--
-- The five functions at the end decided by the names owner, admin, editor and viewer. They now ask for the right as well.
--
-- Tenant convention: org_id, row-level security enabled and forced, the org_isolation, platform_roles, backup_read and guest_limit policies.
-- Expand only: new tables and functions, and functions that answer as before while nobody has an own role.
create table org_roles (
  org_id uuid not null references organizations(id) on delete cascade,
  id uuid not null,
  name citext not null check (length(name::text) between 1 and 200),
  description text not null default '' check (length(description) <= 1000),
  made_from text check (length(made_from) between 1 and 200),
  rights text[] not null check (cardinality(rights) <= 500),
  known text[] not null check (cardinality(known) <= 500),
  version int not null default 1 check (version >= 1),
  created_by uuid references users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_by uuid references users(id) on delete set null,
  updated_at timestamptz not null default now(),
  primary key (org_id, id),
  unique (org_id, name)
);
create index org_roles_created_by_idx on org_roles (created_by) where created_by is not null;
create index org_roles_updated_by_idx on org_roles (updated_by) where updated_by is not null;

create table org_role_grants (
  org_id uuid not null references organizations(id) on delete cascade,
  id uuid not null,
  role_id uuid not null,
  user_id uuid,
  group_id uuid,
  directory_group_id uuid,
  token_id uuid references api_tokens(id) on delete cascade,
  given_by uuid references users(id) on delete set null,
  given_at timestamptz not null default now(),
  primary key (org_id, id),
  check (num_nonnulls(user_id, group_id, directory_group_id, token_id) = 1),
  foreign key (org_id, role_id) references org_roles (org_id, id) on delete cascade,
  foreign key (org_id, user_id) references memberships (org_id, user_id) on delete cascade,
  foreign key (org_id, group_id) references org_groups (org_id, id) on delete cascade,
  foreign key (org_id, directory_group_id) references org_directory_groups (org_id, id) on delete cascade
);
-- One row for each holder of a role; and who has a role.
create unique index org_role_grants_once on org_role_grants (org_id, role_id, coalesce(user_id, group_id, directory_group_id, token_id));
-- What somebody has.
create index org_role_grants_user_idx on org_role_grants (org_id, user_id) where user_id is not null;
create index org_role_grants_group_idx on org_role_grants (org_id, group_id) where group_id is not null;
create index org_role_grants_directory_idx on org_role_grants (org_id, directory_group_id) where directory_group_id is not null;
create index org_role_grants_token_idx on org_role_grants (token_id) where token_id is not null;
create index org_role_grants_given_by_idx on org_role_grants (given_by) where given_by is not null;

do $$
declare t text;
begin
  foreach t in array array['org_roles', 'org_role_grants'] loop
    execute format('alter table %I enable row level security', t);
    execute format('alter table %I force row level security', t);
    execute format('create policy org_isolation on %I using (org_id = nullif(current_setting(''app.org_id'', true), '''')::uuid) with check (org_id = nullif(current_setting(''app.org_id'', true), '''')::uuid)', t);
    execute format('create policy platform_roles on %I as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true)', t);
    execute format('create policy backup_read on %I as permissive for select to nexgile_backup using (true)', t);
    execute format('create policy guest_limit on %I as restrictive for select to nexgile_app using ((select public.guest_open()))', t);
  end loop;
end $$;

-- Whether own roles count in this organisation, as the transaction says.
create function own_roles_on(p_org uuid) returns boolean
language sql stable parallel safe set search_path = pg_catalog, public as $$
  select p_org::text = any (string_to_array(coalesce(current_setting('app.own_roles', true), ''), ','))
$$;

-- The own roles that a person has in an organisation, by themselves or through a group, each once.
create function own_roles_of(p_org uuid, p_user uuid) returns setof uuid
language sql stable parallel safe security definer set search_path = pg_catalog, public rows 5 as $$
  select g.role_id from public.org_role_grants g where public.own_roles_on(p_org) and g.org_id = p_org and g.user_id = p_user
  union
  select g.role_id from public.org_group_members m join public.org_role_grants g on g.org_id = m.org_id and g.group_id = m.group_id
  where public.own_roles_on(p_org) and m.org_id = p_org and m.user_id = p_user
  union
  select g.role_id from public.org_directory_people d
    join public.org_directory_members m on m.org_id = d.org_id and m.person_id = d.id
    join public.org_role_grants g on g.org_id = m.org_id and g.directory_group_id = m.group_id
  where public.own_roles_on(p_org) and d.org_id = p_org and d.user_id = p_user and d.active
$$;

-- The rights of these roles together: null for somebody without an own role, and an empty list for one whose own roles hold none.
create function own_rights(p_org uuid, p_user uuid) returns text[]
language sql stable parallel safe security definer set search_path = pg_catalog, public as $$
  select case when count(o.id) > 0 then coalesce(array_agg(distinct r.name order by r.name) filter (where r.name is not null), '{}') end
  from public.own_roles_of(p_org, p_user) h (id) join public.org_roles o on o.org_id = p_org and o.id = h.id left join lateral unnest(o.rights) as r (name) on true
$$;

-- The rights of a service token's own roles.
create function own_token_rights(p_org uuid, p_token uuid) returns text[]
language sql stable parallel safe security definer set search_path = pg_catalog, public as $$
  select coalesce(array_agg(distinct r.name order by r.name), '{}')
  from public.org_role_grants g join public.org_roles o on o.org_id = g.org_id and o.id = g.role_id cross join lateral unnest(o.rights) as r (name)
  where public.own_roles_on(p_org) and g.org_id = p_org and g.token_id = p_token
$$;

-- Everybody who has one of these rights through an own role.
create function people_with_own_right(p_org uuid, p_rights text[]) returns setof uuid
language sql stable parallel safe security definer set search_path = pg_catalog, public rows 20 as $$
  with held as materialized (select o.id from public.org_roles o where public.own_roles_on(p_org) and o.org_id = p_org and o.rights && p_rights)
  select g.user_id from held h join public.org_role_grants g on g.org_id = p_org and g.role_id = h.id where g.user_id is not null
  union
  select m.user_id from held h join public.org_role_grants g on g.org_id = p_org and g.role_id = h.id join public.org_group_members m on m.org_id = p_org and m.group_id = g.group_id
  union
  select d.user_id from held h join public.org_role_grants g on g.org_id = p_org and g.role_id = h.id
    join public.org_directory_members m on m.org_id = p_org and m.group_id = g.directory_group_id
    join public.org_directory_people d on d.org_id = p_org and d.id = m.person_id
  where d.user_id is not null and d.active
$$;

-- Whether a person has one of these rights through an own role.
create function own_right_held(p_org uuid, p_user uuid, p_rights text[]) returns boolean
language sql stable parallel safe security definer set search_path = pg_catalog, public as $$
  select exists (select 1 from public.own_roles_of(p_org, p_user) h (id) join public.org_roles o on o.org_id = p_org and o.id = h.id where o.rights && p_rights)
$$;

do $$
declare f text;
begin
  foreach f in array array['own_roles_on(uuid)', 'own_roles_of(uuid, uuid)', 'own_rights(uuid, uuid)', 'own_token_rights(uuid, uuid)', 'people_with_own_right(uuid, text[])', 'own_right_held(uuid, uuid, text[])'] loop
    execute format('revoke all on function %s from public', f);
    execute format('grant execute on function %s to nexgile_app, nexgile_system', f);
  end loop;
end $$;

-- What a person sees of a project they have a role on parts of only (0293): somebody who runs every project has no parts, and one whose own role lets them
-- work in Specs is no Viewer.
create or replace function area_projects_of(p_user uuid) returns table (project_id uuid, role text)
language sql stable security definer set search_path = pg_catalog, public as $$
  select a.project_id, case when (m.role = 'viewer' and not public.own_right_held(a.org_id, a.user_id, '{specs.work,specs.manage}')) or exists (select 1 from public.parity_closings c where c.org_id = a.org_id and c.read_only_project_id = a.project_id and c.closed_at is not null) then 'viewer' else a.role end
  from public.spec_project_area_members a
  join public.memberships m on m.org_id = a.org_id and m.user_id = a.user_id and m.role in ('editor', 'viewer') and not public.own_right_held(a.org_id, a.user_id, '{specs.manage}')
  join public.spec_projects p on p.org_id = a.org_id and p.id = a.project_id and p.visibility = 'private'
  where a.org_id = public.limited_list_org() and a.user_id = p_user
    and not exists (select 1 from public.spec_project_members w where w.org_id = a.org_id and w.project_id = a.project_id and w.user_id = a.user_id)
$$;

-- The people whose names a guest of a project sees (0546): also who runs every project through an own role.
create or replace function guest_project_people() returns setof uuid language sql stable security definer set search_path = pg_catalog, public cost 1 rows 50 as $$
  with own as materialized (select o.id from public.guest_own_projects() o (id)), org as materialized (select public.limited_list_org() as id)
  select public.area_viewer()
  union select m.user_id from own o join public.spec_project_members m on m.org_id = (select id from org) and m.project_id = o.id
  union select a.user_id from own o join public.spec_project_area_members a on a.org_id = (select id from org) and a.project_id = o.id
  union select g.user_id from own o join public.org_guest_grants gr on gr.org_id = (select id from org) and gr.project_id = o.id join public.org_guests g on g.org_id = gr.org_id and g.id = gr.guest_id
  union select gr.created_by from own o join public.org_guest_grants gr on gr.org_id = (select id from org) and gr.project_id = o.id and gr.created_by is not null
  union select m.user_id from public.memberships m
    where m.org_id = (select id from org) and exists (select 1 from own o join public.spec_activity a on a.org_id = (select id from org) and a.project_id = o.id and a.actor_user_id = m.user_id)
  union select public.guest_looked_after((select id from org), array(select o.id from own o),
    array(select m.user_id from public.memberships m where m.org_id = (select id from org) and m.role in ('owner', 'admin')
      union select public.people_with_own_right((select id from org), '{specs.manage}')))
$$;

-- The shared sources that the reader sees nothing of (0320): whoever runs every project sees them all.
create or replace function shared_sources_beside(p_project_id uuid) returns uuid[]
language sql stable security definer set search_path = pg_catalog, public as $$
  with asks as materialized (
    select nullif(current_setting('app.org_id', true), '')::uuid as org_id,
      coalesce(current_setting('app.file_reader', true), '') = 'platform' as reads_all,
      nullif(nullif(current_setting('app.file_reader', true), ''), 'platform')::uuid as user_id,
      coalesce(current_setting('app.file_reader', true), '') = '' and coalesce(current_setting('app.service_token', true), '') = 'on' as is_service
  )
  select coalesce(array_agg(s.id), '{}')
  from asks a join public.knowledge_sources s on s.org_id = a.org_id and s.shared
  where (p_project_id is not null and not exists (
      select 1 from public.knowledge_source_projects g where g.org_id = s.org_id and g.source_id = s.id and g.project_id = p_project_id))
    or not (a.reads_all
      or exists (select 1 from public.memberships m where m.org_id = s.org_id and m.user_id = a.user_id and m.role in ('owner', 'admin'))
      or public.own_right_held(a.org_id, a.user_id, '{specs.manage}')
      or exists (
        select 1 from public.knowledge_source_projects g join public.spec_projects p on p.org_id = g.org_id and p.id = g.project_id and p.archived_at is null
        where g.org_id = s.org_id and g.source_id = s.id
          and case when p.visibility = 'organisation' then a.is_service or exists (select 1 from public.memberships m where m.org_id = s.org_id and m.user_id = a.user_id)
            else exists (select 1 from public.spec_project_members w join public.memberships m on m.org_id = w.org_id and m.user_id = w.user_id where w.org_id = s.org_id and w.project_id = p.id and w.user_id = a.user_id) end))
$$;

-- What a person may do in the units of Studio (0476): whoever looks after its people has every unit, and one whose own role lets them build counts as an Editor.
create or replace function org_unit_rights(p_org uuid, p_user uuid) returns table (unit_id uuid, may smallint, runs smallint)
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
  ) r group by r.id
$$;

-- The private projects that are shut to a person, in a transaction without an organisation (0532): not to whoever runs every project.
create or replace function spec_projects_shut_to(p_user uuid) returns setof text
language sql stable parallel safe security definer set search_path = pg_catalog, public rows 100 as $$
  select unnest(array[p.id::text, p.org_id::text || '/' || p.key])
  from public.memberships m join public.spec_projects p on p.org_id = m.org_id
  where m.user_id = p_user and m.role not in ('owner', 'admin') and not public.own_right_held(m.org_id, p_user, '{specs.manage}') and p.kind in ('project', 'programme') and p.visibility = 'private'
    and p.id not in (select r.project_id from public.spec_project_members r where r.user_id = p_user union all select a.project_id from public.spec_project_area_members a where a.user_id = p_user)
$$;

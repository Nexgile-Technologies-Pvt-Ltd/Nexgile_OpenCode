-- BLD-9 (#2208): the way of an organisation, from development through test to live (apps/platform-api/src/studio/ways/, docs/agents/ways.md).
--
-- studio_ways: one way. steps: an array of 2 to 6 steps in their order, each `{id, name, branch, needs, places}`:
--   branch: `{kind: 'others'}` for the first one, which is every branch that is no step of its own, `{kind: 'main'}`, or `{kind: 'named', name}`;
--   needs: what must be true before something comes into it: `{tests, second, people, title, judge}`; people are ids, and one of them says yes;
--   places: the areas that get its releases: `{runtimeId, area}`. A Runtime that is not connected any more stays there until somebody takes it out.
--   version: one more with every change, so that nobody writes over what somebody else changed. is_default: the way of every project that has chosen none.
--
-- studio_project_ways: which way a project goes, when somebody chose. way_id null: none at all. No row: the way that is the default. When a way is deleted, its
-- projects go the default one again. project_id is the main branch, which stands for the project.
--
-- studio_step_values: the places of a project whose value belongs to the step: the file, and the fields that lead there. path `[]`: the whole file. What
-- stands there is in the files of each branch and nowhere else.
--
-- studio_releases.places: the areas that get this release, `[{runtimeId, area}]`, as the step of its branch said when it was released. Null: every Runtime
-- that may have the project, as before.
--
-- Functions, for the queries that ask what holds for a branch (../../apps/platform-api/src/studio/branches/store.ts):
--   studio_way_of(org, main project): the way that it goes, or null.
--   studio_step_of(org, main project, name of the branch, whether it is the main one): the step as JSON with its place `nth` in the way, from 0. Null: the project goes none.
--
-- Tenant convention: org_id, row-level security enabled and forced, the org_isolation, platform_roles, backup_read and guest_limit policies, and
-- project_access for the two tables of a project. Expand only: tables, functions, and a column without a value.

create table studio_ways (
  org_id uuid not null references organizations(id) on delete cascade,
  id uuid not null,
  name text not null check (char_length(name) between 1 and 60),
  is_default boolean not null default false,
  steps jsonb not null check (jsonb_typeof(steps) = 'array' and jsonb_array_length(steps) between 2 and 6),
  version integer not null default 1 check (version >= 1),
  made_by uuid references users(id) on delete set null,
  made_at timestamptz not null,
  changed_by uuid references users(id) on delete set null,
  changed_at timestamptz not null,
  primary key (org_id, id)
);
create unique index studio_ways_name_idx on studio_ways (org_id, lower(name));
create unique index studio_ways_default_idx on studio_ways (org_id) where is_default;
create index studio_ways_made_by_idx on studio_ways (made_by) where made_by is not null;
create index studio_ways_changed_by_idx on studio_ways (changed_by) where changed_by is not null;

create table studio_project_ways (
  org_id uuid not null references organizations(id) on delete cascade,
  project_id uuid not null,
  way_id uuid,
  set_by uuid references users(id) on delete set null,
  set_at timestamptz not null,
  primary key (org_id, project_id),
  foreign key (org_id, project_id) references studio_projects (org_id, id) on delete cascade,
  foreign key (org_id, way_id) references studio_ways (org_id, id) on delete cascade
);
create index studio_project_ways_way_idx on studio_project_ways (org_id, way_id);
create index studio_project_ways_set_by_idx on studio_project_ways (set_by) where set_by is not null;

create table studio_step_values (
  org_id uuid not null references organizations(id) on delete cascade,
  id uuid not null,
  project_id uuid not null,
  file text not null check (octet_length(file) between 1 and 1024),
  path jsonb not null default '[]' check (jsonb_typeof(path) = 'array' and jsonb_array_length(path) <= 50 and octet_length(path::text) <= 60000),
  added_by uuid references users(id) on delete set null,
  added_at timestamptz not null,
  primary key (org_id, id),
  foreign key (org_id, project_id) references studio_projects (org_id, id) on delete cascade
);
create unique index studio_step_values_place_idx on studio_step_values (org_id, project_id, file, md5(path::text));
create index studio_step_values_added_by_idx on studio_step_values (added_by) where added_by is not null;

alter table studio_releases add column places jsonb check (jsonb_typeof(places) = 'array' and jsonb_array_length(places) <= 10);

create function studio_way_of(p_org uuid, p_main uuid) returns uuid language sql stable set search_path = '' as $$
  select case when w.project_id is null then (select y.id from public.studio_ways y where y.org_id = p_org and y.is_default) else w.way_id end
  from (select 1) one left join public.studio_project_ways w on w.org_id = p_org and w.project_id = p_main
$$;

create function studio_step_of(p_org uuid, p_main uuid, p_name text, p_is_main boolean) returns jsonb language sql stable set search_path = '' as $$
  select (select s.value || jsonb_build_object('nth', s.ordinality - 1) from jsonb_array_elements(y.steps) with ordinality s
    where s.ordinality = 1 or case s.value->'branch'->>'kind' when 'main' then p_is_main when 'named' then lower(s.value->'branch'->>'name') = lower(p_name) else false end
    order by s.ordinality desc limit 1)
  from public.studio_ways y where y.org_id = p_org and y.id = public.studio_way_of(p_org, p_main)
$$;

alter table studio_ways enable row level security;
alter table studio_ways force row level security;
create policy org_isolation on studio_ways using (org_id = nullif(current_setting('app.org_id', true), '')::uuid) with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on studio_ways as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on studio_ways as permissive for select to nexgile_backup using (true);
create policy guest_limit on studio_ways as restrictive for select to nexgile_app using ((select public.guest_open()));

alter table studio_project_ways enable row level security;
alter table studio_project_ways force row level security;
create policy org_isolation on studio_project_ways using (org_id = nullif(current_setting('app.org_id', true), '')::uuid) with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on studio_project_ways as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on studio_project_ways as permissive for select to nexgile_backup using (true);
create policy guest_limit on studio_project_ways as restrictive for select to nexgile_app using ((select public.guest_open()));
create policy project_access on studio_project_ways as restrictive for select to nexgile_app using ((select public.studio_projects_open()) or project_id not in (select public.studio_projects_shut()));

alter table studio_step_values enable row level security;
alter table studio_step_values force row level security;
create policy org_isolation on studio_step_values using (org_id = nullif(current_setting('app.org_id', true), '')::uuid) with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on studio_step_values as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on studio_step_values as permissive for select to nexgile_backup using (true);
create policy guest_limit on studio_step_values as restrictive for select to nexgile_app using ((select public.guest_open()));
create policy project_access on studio_step_values as restrictive for select to nexgile_app using ((select public.studio_projects_open()) or project_id not in (select public.studio_projects_shut()));

revoke all on function studio_way_of(uuid, uuid) from public;
revoke all on function studio_step_of(uuid, uuid, text, boolean) from public;
grant execute on function studio_way_of(uuid, uuid) to nexgile_app, nexgile_system;
grant execute on function studio_step_of(uuid, uuid, text, boolean) to nexgile_app, nexgile_system;

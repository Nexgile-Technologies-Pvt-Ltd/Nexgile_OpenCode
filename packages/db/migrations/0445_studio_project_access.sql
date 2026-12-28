-- ORG-1 (#2053): who may see and change a project of Studio (apps/platform-api/src/studio/access/, docs/agents/project-members.md).
--
-- studio_projects.access: `everyone`: every member of the organisation sees the project, and their role says what they may do there,
-- as before. `people`: only the people and groups of studio_project_people do. Every project that is here stays as it is.
--
-- studio_project_people: one row for each person, group of the company's directory, or group made in the organisation. `may`, each with
-- the ones before it: `look`, `change`, `release` (approve and sign releases, and approve in the business map), `manage` (who may see the
-- project, its Git and its deletion). It never gives more than the person's role in the organisation does. `how`: they made the project
-- (`made`), somebody added them (`added`), or an Owner or Admin of the organisation let themselves in and said why (`took`, `reason`).
-- The row of a person hangs on their membership, so it goes when they leave; whoever comes back has to be added again.
--
-- org_groups, org_group_members: groups that Owners and Admins make here, beside those that a directory sends (0409).
-- studio_access_settings: whether a new project is for everybody or for its maker alone at first. No row: for everybody.
--
-- The rule in the database: the restrictive policy `project_access` shows a person only the projects that are for everybody and those
-- they have a right on, and what hangs on a project only with the project. Whoever reads "the projects" leaves the others out without
-- knowing of them: lists, counts, searches, joins. A transaction without a person is a job of the platform and sees all; what
-- it tells somebody has to be asked for that person. A service token acts for nobody and sees what is for everybody.
--
-- studio_releases.was_private: the release was of a project that only some people saw, and the project is gone for good. It stays
-- hidden from everybody but the people who look after the Runtimes, who ask as the platform.
--
-- Tenant convention: org_id, row-level security enabled and forced, the org_isolation, platform_roles, backup_read and guest_limit policies.
-- Expand only: new tables, columns with a default, functions and policies.
alter table studio_projects add column access text not null default 'everyone';
alter table studio_projects add constraint studio_projects_access_check check (access in ('everyone', 'people')) not valid;
alter table studio_projects validate constraint studio_projects_access_check;
alter table studio_releases add column was_private boolean not null default false;

create table org_groups (
  id uuid primary key,
  org_id uuid not null references organizations(id) on delete cascade,
  name citext not null check (length(name::text) between 1 and 100),
  description text not null default '' check (length(description) <= 500),
  created_by uuid references users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (org_id, id),
  unique (org_id, name)
);
create index org_groups_created_by_idx on org_groups (created_by) where created_by is not null;

create table org_group_members (
  org_id uuid not null,
  group_id uuid not null,
  user_id uuid not null,
  added_by uuid references users(id) on delete set null,
  added_at timestamptz not null default now(),
  primary key (org_id, group_id, user_id),
  foreign key (org_id, group_id) references org_groups (org_id, id) on delete cascade,
  foreign key (org_id, user_id) references memberships (org_id, user_id) on delete cascade
);
create index org_group_members_user_idx on org_group_members (org_id, user_id);
create index org_group_members_added_by_idx on org_group_members (added_by) where added_by is not null;

create table studio_project_people (
  id uuid primary key,
  org_id uuid not null references organizations(id) on delete cascade,
  project_id uuid not null,
  user_id uuid,
  group_id uuid,
  directory_group_id uuid,
  may text not null check (may in ('look', 'change', 'release', 'manage')),
  how text not null check (how in ('made', 'added', 'took')),
  reason text check (length(reason) between 1 and 500),
  added_by uuid references users(id) on delete set null,
  added_at timestamptz not null default now(),
  check (num_nonnulls(user_id, group_id, directory_group_id) = 1),
  check (how = 'added' or user_id is not null),
  check (how <> 'took' or reason is not null),
  foreign key (org_id, project_id) references studio_projects (org_id, id) on delete cascade,
  foreign key (org_id, user_id) references memberships (org_id, user_id) on delete cascade,
  foreign key (org_id, group_id) references org_groups (org_id, id) on delete cascade,
  foreign key (org_id, directory_group_id) references org_directory_groups (org_id, id) on delete cascade
);
-- One row for each on a project; and what goes with the project.
create unique index studio_project_people_project_idx on studio_project_people (org_id, project_id, coalesce(user_id, group_id, directory_group_id));
-- What a person has a right on, themselves and through their groups.
create index studio_project_people_user_idx on studio_project_people (org_id, user_id) where user_id is not null;
create index studio_project_people_group_idx on studio_project_people (org_id, group_id) where group_id is not null;
create index studio_project_people_directory_idx on studio_project_people (org_id, directory_group_id) where directory_group_id is not null;
create index studio_project_people_added_by_idx on studio_project_people (added_by) where added_by is not null;

create table studio_access_settings (
  org_id uuid primary key references organizations(id) on delete cascade,
  new_projects text not null check (new_projects in ('everyone', 'people')),
  updated_by uuid references users(id) on delete set null,
  updated_at timestamptz not null default now()
);

do $$
declare t text;
begin
  foreach t in array array['org_groups', 'org_group_members', 'studio_project_people', 'studio_access_settings'] loop
    execute format('alter table %I enable row level security', t);
    execute format('alter table %I force row level security', t);
    execute format('create policy org_isolation on %I using (org_id = nullif(current_setting(''app.org_id'', true), '''')::uuid) with check (org_id = nullif(current_setting(''app.org_id'', true), '''')::uuid)', t);
    execute format('create policy platform_roles on %I as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true)', t);
    execute format('create policy backup_read on %I as permissive for select to nexgile_backup using (true)', t);
    execute format('create policy guest_limit on %I as restrictive for select to nexgile_app using ((select public.guest_open()))', t);
  end loop;
end $$;

-- Whoever made a project manages it, as long as they are a member.
insert into studio_project_people (id, org_id, project_id, user_id, may, how, added_by, added_at)
select gen_random_uuid(), p.org_id, p.id, p.created_by, 'manage', 'made', p.created_by, p.created_at
from studio_projects p join memberships m on m.org_id = p.org_id and m.user_id = p.created_by;

-- The person the transaction reads for. Null: nobody, a job of the platform.
create function studio_reader() returns uuid
language sql stable parallel safe set search_path = pg_catalog, public as $$
  select coalesce(nullif(current_setting('app.user_id', true), ''), nullif(current_setting('app.reader_id', true), ''))::uuid
$$;

-- What a person has a right on in an organisation, themselves or through a group: 1 look, 2 change, 3 release, 4 manage. The strongest counts.
create function studio_project_rights(p_org uuid, p_user uuid) returns table (project_id uuid, may smallint)
language sql stable parallel safe security definer set search_path = pg_catalog, public rows 100 as $$
  select r.project_id, max(case r.may when 'look' then 1 when 'change' then 2 when 'release' then 3 else 4 end)::smallint
  from (
    select p.project_id, p.may from public.studio_project_people p where p.org_id = p_org and p.user_id = p_user
    union all
    select p.project_id, p.may from public.org_group_members m
      join public.studio_project_people p on p.org_id = m.org_id and p.group_id = m.group_id
    where m.org_id = p_org and m.user_id = p_user
    union all
    select p.project_id, p.may from public.org_directory_people d
      join public.org_directory_members m on m.org_id = d.org_id and m.person_id = d.id
      join public.studio_project_people p on p.org_id = m.org_id and p.directory_group_id = m.group_id
    where d.org_id = p_org and d.user_id = p_user and d.active
  ) r group by r.project_id
$$;

-- One project of the organisation of the transaction for one person: who sees it, and what the person has there. No row: there is no such project.
create function studio_project_right(p_project uuid, p_user uuid) returns table (access text, may smallint)
language sql stable parallel safe security definer set search_path = pg_catalog, public rows 1 as $$
  select p.access, r.may from public.studio_projects p left join public.studio_project_rights(p.org_id, p_user) r on r.project_id = p.id
  where p.org_id = nullif(current_setting('app.org_id', true), '')::uuid and p.id = p_project
$$;

-- Whether a project is shut to a person, in the transaction of a person, which has no organisation: for the list of their notifications.
create function studio_project_shut_to(p_org uuid, p_project text, p_user uuid) returns boolean
language sql stable parallel safe security definer set search_path = pg_catalog, public as $$
  select exists (
    select 1 from public.studio_projects p where p.org_id = p_org and p.id::text = p_project and p.access = 'people'
      and p.id not in (select r.project_id from public.studio_project_rights(p_org, p_user) r))
$$;

-- The projects that are shut to the reader of this transaction.
create function studio_projects_shut() returns setof uuid
language sql stable parallel safe security definer set search_path = pg_catalog, public cost 1 rows 100 as $$
  select p.id from public.studio_projects p
  where p.org_id = nullif(current_setting('app.org_id', true), '')::uuid and p.access = 'people' and public.studio_reader() is not null
    and (current_setting('app.service_token', true) = 'on' or p.id not in (select r.project_id from public.studio_project_rights(nullif(current_setting('app.org_id', true), '')::uuid, public.studio_reader()) r))
$$;

-- Whether none is: the first look of each policy, once a statement.
create function studio_projects_open() returns boolean
language plpgsql stable parallel safe security definer set search_path = pg_catalog, public cost 1 as $$
begin
  if public.studio_reader() is null then return true; end if;
  if not exists (select 1 from public.studio_projects p where p.org_id = nullif(current_setting('app.org_id', true), '')::uuid and p.access = 'people') then return true; end if;
  return not exists (select 1 from public.studio_projects_shut());
end
$$;
do $$
declare f text;
begin
  foreach f in array array['studio_reader()', 'studio_project_rights(uuid, uuid)', 'studio_project_right(uuid, uuid)', 'studio_project_shut_to(uuid, text, uuid)', 'studio_projects_shut()', 'studio_projects_open()'] loop
    execute format('revoke all on function %s from public', f);
    execute format('grant execute on function %s to nexgile_app', f);
  end loop;
end $$;

create policy project_access on studio_projects as restrictive for select to nexgile_app
  using (access = 'everyone' or (select public.studio_projects_open()) or id not in (select public.studio_projects_shut()));

do $$
declare r record;
begin
  -- What has the id of its project.
  for r in select unnest(array[
    'studio_project_people', 'studio_versions', 'studio_files', 'studio_maps', 'studio_map_entries', 'studio_map_decisions', 'studio_runtime_orders', 'studio_git_links',
    'studio_git_commits', 'studio_test_sets', 'studio_test_cases', 'studio_chats', 'studio_chat_documents', 'studio_test_reports', 'studio_tries', 'studio_project_origins',
    'studio_text_uses', 'studio_registry_notes'
  ]) as name loop
    execute format('create policy project_access on %I as restrictive for select to nexgile_app using ((select public.studio_projects_open()) or project_id not in (select public.studio_projects_shut()))', r.name);
  end loop;
  -- What hangs on one of those is shown with it.
  for r in select * from (values
    ('studio_chat_messages', 'studio_chats', 'chat_id'),
    ('studio_chat_readings', 'studio_chats', 'chat_id'),
    ('studio_drafts', 'studio_chats', 'chat_id'),
    ('studio_try_steps', 'studio_tries', 'try_id'),
    ('studio_try_said', 'studio_tries', 'try_id'),
    ('studio_release_files', 'studio_releases', 'release_id')
  ) v(name, parent, link) loop
    execute format('create policy project_access on %I as restrictive for select to nexgile_app using ((select public.studio_projects_open()) or exists (select 1 from public.%I parent where parent.org_id = %I.org_id and parent.id = %I.%I))',
      r.name, r.parent, r.name, r.name, r.link);
  end loop;
end $$;
-- A release stays when its project is gone.
create policy project_access on studio_releases as restrictive for select to nexgile_app
  using (case when project_id is null then not was_private or public.studio_reader() is null else (select public.studio_projects_open()) or project_id not in (select public.studio_projects_shut()) end);

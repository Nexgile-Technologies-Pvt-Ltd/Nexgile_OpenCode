-- BLD-3 (#2202): notes of one's own about agents, a name and a value (apps/platform-api/src/studio/registry, docs/agents/agents-list.md), beside
-- the folder, the tags and the person of 0441_studio_registry.sql.
--
-- studio_registry_fields: a name that the organisation fixes for every agent: which kind of value it has, whether it must be there, and who
-- changes it. `choices`: what can be chosen, for the kind `choice`. `several`: more than one of them at once. `changed_by_whom`: `edit` everybody
-- who may change the project of the agent, `answers` the person who answers for the agent, `manages` Owners and
-- Admins.
--
-- studio_registry_values: one note of one agent, which is `agent` of a project or an agent of another platform (`outside_id`). A value belongs to
-- a field by its name (`name_key`, the name without the difference between capital and small letters), so what was noted before a field is
-- fixed stays, and so does what a field held that is not fixed any more. `vals`: a text, a number, a day, or the choices; empty with `person_id`,
-- the member whom it names. A row with neither is a note that somebody took away: its `revision` goes on, so that nobody writes over what
-- somebody else noted meanwhile.
--
-- studio_registry_value_history: what each note was, from the first change on. The oldest ones go when there are more than 50 of one note.
--
-- studio_runtime_agents.doors: how people reach an agent there beside the Console: `channel` in a chat program, `public` without an account. An
-- older Runtime does not tell it.
--
-- Tenant convention: org_id, row-level security enabled and forced, the org_isolation, platform_roles, backup_read, guest_limit and
-- project_access policies, indexes starting with org_id. Expand only: three new tables and a column that can be null.
create table studio_registry_fields (
  id uuid not null,
  org_id uuid not null references organizations(id) on delete cascade,
  name text not null check (length(name) between 1 and 100),
  name_key text not null check (length(name_key) between 1 and 400),
  kind text not null check (kind in ('text', 'number', 'day', 'choice', 'person')),
  choices text[] not null default '{}' check (cardinality(choices) <= 100),
  several boolean not null default false,
  is_required boolean not null default false,
  changed_by_whom text not null default 'edit' check (changed_by_whom in ('edit', 'answers', 'manages')),
  revision integer not null default 1 check (revision >= 1),
  created_by uuid references users(id) on delete set null,
  created_at timestamptz not null default now(),
  changed_by uuid references users(id) on delete set null,
  changed_at timestamptz not null,
  primary key (org_id, id),
  unique (org_id, name_key),
  check ((kind = 'choice') = (cardinality(choices) > 0))
);
alter table studio_registry_fields enable row level security;
alter table studio_registry_fields force row level security;
create policy org_isolation on studio_registry_fields
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on studio_registry_fields as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on studio_registry_fields as permissive for select to nexgile_backup using (true);
create policy guest_limit on studio_registry_fields as restrictive for select to nexgile_app using ((select public.guest_open()));

create table studio_registry_values (
  org_id uuid not null references organizations(id) on delete cascade,
  id uuid not null,
  project_id uuid,
  agent text check (length(agent) between 1 and 200),
  outside_id uuid,
  name text not null check (length(name) between 1 and 100),
  name_key text not null check (length(name_key) between 1 and 400),
  vals text[] not null default '{}' check (cardinality(vals) <= 20),
  person_id uuid references users(id) on delete set null,
  revision integer not null default 1 check (revision >= 1),
  changed_by uuid references users(id) on delete set null,
  changed_at timestamptz not null,
  primary key (org_id, id),
  check ((project_id is null) = (agent is null)),
  check ((project_id is null) <> (outside_id is null)),
  check (person_id is null or cardinality(vals) = 0),
  foreign key (org_id, project_id) references studio_projects (org_id, id) on delete cascade,
  foreign key (org_id, outside_id) references studio_registry_outside (org_id, id) on delete cascade
);
create unique index studio_registry_values_agent on studio_registry_values (org_id, project_id, agent, name_key) where project_id is not null;
create unique index studio_registry_values_outside on studio_registry_values (org_id, outside_id, name_key) where outside_id is not null;
create index studio_registry_values_person on studio_registry_values (org_id, person_id) where person_id is not null;
alter table studio_registry_values enable row level security;
alter table studio_registry_values force row level security;
create policy org_isolation on studio_registry_values
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on studio_registry_values as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on studio_registry_values as permissive for select to nexgile_backup using (true);
create policy guest_limit on studio_registry_values as restrictive for select to nexgile_app using ((select public.guest_open()));
create policy project_access on studio_registry_values as restrictive for select to nexgile_app
  using (project_id is null or (select public.studio_projects_open()) or project_id not in (select public.studio_projects_shut()));

create table studio_registry_value_history (
  org_id uuid not null,
  value_id uuid not null,
  revision integer not null check (revision >= 1),
  -- As in the row of the value, so that who may not see the project sees nothing of what was noted there.
  project_id uuid,
  name text not null check (length(name) between 1 and 100),
  vals text[] not null check (cardinality(vals) <= 20),
  person_id uuid references users(id) on delete set null,
  by_file boolean not null default false,
  changed_by uuid references users(id) on delete set null,
  changed_at timestamptz not null,
  primary key (org_id, value_id, revision),
  foreign key (org_id, value_id) references studio_registry_values (org_id, id) on delete cascade
);
create index studio_registry_value_history_person on studio_registry_value_history (org_id, person_id) where person_id is not null;
alter table studio_registry_value_history enable row level security;
alter table studio_registry_value_history force row level security;
create policy org_isolation on studio_registry_value_history
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on studio_registry_value_history as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on studio_registry_value_history as permissive for select to nexgile_backup using (true);
create policy guest_limit on studio_registry_value_history as restrictive for select to nexgile_app using ((select public.guest_open()));
create policy project_access on studio_registry_value_history as restrictive for select to nexgile_app
  using (project_id is null or (select public.studio_projects_open()) or project_id not in (select public.studio_projects_shut()));

alter table studio_runtime_agents add column doors text[] check (doors <@ array['channel', 'public']);

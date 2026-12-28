-- LIB-1 (#2076): what an organisation notes about its agents (apps/platform-api/src/studio/registry, docs/agents/agents-list.md): who answers
-- for each one, its folder and its tags, the agents that run on other platforms, the lists that a person keeps, and how agents do in the
-- connected Runtimes. The agents themselves stay in the files of the projects.
--
-- studio_registry_folders: `name_key` is the name without the difference between capital and small letters.
--
-- studio_registry_notes: what people noted about `agents/<agent>.yaml` of a project. There is a row only for an agent about which somebody
-- noted something. Who answers for it is a member (owner_id) or a role that the organisation names (owner_role), never both. `revision`
-- goes up with each change, so that nobody overwrites what somebody else noted meanwhile.
--
-- studio_registry_outside: an agent of another platform, with the same notes. card_address: where its card of the A2A protocol stands. That
-- card is asked for each hour: asked_at, answers, took_ms, and since when it is so. card: what it said last.
--
-- studio_registry_views: a filter with its order that a person keeps under a name, for themselves.
--
-- studio_runtime_agent_numbers: in how many runs an agent worked on a day in an area, in how many of them it failed, and what its models cost,
-- as the Runtime told it. Runs for tests are not in them.
--
-- studio_runtime_agents: every agent that is active in an area, with when it worked last there, and what came of the harmless question that its
-- package has for it, the last time that the Runtime asked it. known_since: since when the Runtime tells of it. An older Runtime tells nothing
-- of agents, and has no row.
--
-- studio_release_settings.owners_needed: every agent needs somebody who answers for it before its project is released.
--
-- Tenant convention: org_id, row-level security enabled and forced, the org_isolation, platform_roles, backup_read and guest_limit policies,
-- indexes starting with org_id. Expand only: six new tables and a column with a constant default.
create table studio_registry_folders (
  id uuid not null,
  org_id uuid not null references organizations(id) on delete cascade,
  name text not null check (length(name) between 1 and 200),
  name_key text not null check (length(name_key) between 1 and 800),
  created_by uuid references users(id) on delete set null,
  created_at timestamptz not null default now(),
  primary key (org_id, id),
  unique (org_id, name_key)
);
alter table studio_registry_folders enable row level security;
alter table studio_registry_folders force row level security;
create policy org_isolation on studio_registry_folders
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on studio_registry_folders as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on studio_registry_folders as permissive for select to nexgile_backup using (true);
create policy guest_limit on studio_registry_folders as restrictive for select to nexgile_app using ((select public.guest_open()));

create table studio_registry_notes (
  org_id uuid not null,
  project_id uuid not null,
  agent text not null check (length(agent) between 1 and 200),
  folder_id uuid,
  owner_id uuid references users(id) on delete set null,
  owner_role text check (length(owner_role) between 1 and 100),
  tags text[] not null default '{}' check (cardinality(tags) <= 20),
  revision integer not null default 1 check (revision >= 1),
  changed_by uuid references users(id) on delete set null,
  changed_at timestamptz not null,
  primary key (org_id, project_id, agent),
  check (owner_id is null or owner_role is null),
  foreign key (org_id, project_id) references studio_projects (org_id, id) on delete cascade,
  foreign key (org_id, folder_id) references studio_registry_folders (org_id, id) on delete set null (folder_id)
);
create index studio_registry_notes_folder on studio_registry_notes (org_id, folder_id) where folder_id is not null;
create index studio_registry_notes_owner on studio_registry_notes (org_id, owner_id) where owner_id is not null;
alter table studio_registry_notes enable row level security;
alter table studio_registry_notes force row level security;
create policy org_isolation on studio_registry_notes
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on studio_registry_notes as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on studio_registry_notes as permissive for select to nexgile_backup using (true);
create policy guest_limit on studio_registry_notes as restrictive for select to nexgile_app using ((select public.guest_open()));

create table studio_registry_outside (
  id uuid not null,
  org_id uuid not null references organizations(id) on delete cascade,
  name text not null check (length(name) between 1 and 200),
  platform text not null check (length(platform) between 1 and 200),
  address text not null default '' check (length(address) <= 2000),
  purpose text not null check (length(purpose) between 1 and 2000),
  does text not null check (does in ('acts', 'looks', 'answers')),
  sees text not null check (length(sees) between 1 and 2000),    -- which data it gets to see
  contract_until date,
  card_address text check (card_address ~ '^https://' and length(card_address) <= 2000),
  card jsonb check (jsonb_typeof(card) = 'object' and octet_length(card::text) <= 65536),
  asked_at timestamptz,
  answers boolean,
  took_ms integer check (took_ms >= 0),
  since timestamptz,                                             -- since when it answers, or does not
  problem text check (problem ~ '^[a-z][a-z0-9_]{0,59}$'),
  folder_id uuid,
  owner_id uuid references users(id) on delete set null,
  owner_role text check (length(owner_role) between 1 and 100),
  tags text[] not null default '{}' check (cardinality(tags) <= 20),
  revision integer not null default 1 check (revision >= 1),
  created_by uuid references users(id) on delete set null,
  created_at timestamptz not null,
  changed_by uuid references users(id) on delete set null,
  changed_at timestamptz not null,
  primary key (org_id, id),
  check (owner_id is null or owner_role is null),
  check ((asked_at is null) = (answers is null) and (asked_at is null) = (since is null)),
  foreign key (org_id, folder_id) references studio_registry_folders (org_id, id) on delete set null (folder_id)
);
create index studio_registry_outside_folder on studio_registry_outside (org_id, folder_id) where folder_id is not null;
create index studio_registry_outside_owner on studio_registry_outside (org_id, owner_id) where owner_id is not null;
-- the job that asks them looks for the next ones over all organisations
create index studio_registry_outside_ask on studio_registry_outside (asked_at nulls first) where card_address is not null;
alter table studio_registry_outside enable row level security;
alter table studio_registry_outside force row level security;
create policy org_isolation on studio_registry_outside
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on studio_registry_outside as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on studio_registry_outside as permissive for select to nexgile_backup using (true);
create policy guest_limit on studio_registry_outside as restrictive for select to nexgile_app using ((select public.guest_open()));

create table studio_registry_views (
  id uuid not null,
  org_id uuid not null references organizations(id) on delete cascade,
  user_id uuid not null references users(id) on delete cascade,
  name text not null check (length(name) between 1 and 200),
  name_key text not null check (length(name_key) between 1 and 800),
  query jsonb not null check (jsonb_typeof(query) = 'object' and octet_length(query::text) <= 8192),
  created_at timestamptz not null,
  primary key (org_id, id),
  unique (org_id, user_id, name_key)
);
alter table studio_registry_views enable row level security;
alter table studio_registry_views force row level security;
create policy org_isolation on studio_registry_views
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on studio_registry_views as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on studio_registry_views as permissive for select to nexgile_backup using (true);
create policy guest_limit on studio_registry_views as restrictive for select to nexgile_app using ((select public.guest_open()));

create table studio_runtime_agent_numbers (
  org_id uuid not null,
  runtime_id uuid not null,
  day date not null,                               -- in the time zone of the area
  area text not null check (area ~ '^[a-z][a-z0-9-]{0,62}$'),
  package text not null check (package ~ '^[a-z0-9][a-z0-9-]{0,99}$'),
  agent text not null check (agent ~ '^[a-z0-9][a-z0-9-]{0,99}$'),
  runs integer not null check (runs >= 0),
  failed integer not null check (failed >= 0),
  cost_usd numeric(18, 6) not null check (cost_usd >= 0),
  told_at timestamptz not null,
  primary key (org_id, runtime_id, day, area, package, agent),
  foreign key (org_id, runtime_id) references studio_runtimes (org_id, id) on delete cascade
);
create index studio_runtime_agent_numbers_day on studio_runtime_agent_numbers (day);
alter table studio_runtime_agent_numbers enable row level security;
alter table studio_runtime_agent_numbers force row level security;
create policy org_isolation on studio_runtime_agent_numbers
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on studio_runtime_agent_numbers as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on studio_runtime_agent_numbers as permissive for select to nexgile_backup using (true);
create policy guest_limit on studio_runtime_agent_numbers as restrictive for select to nexgile_app using ((select public.guest_open()));

create table studio_runtime_agents (
  org_id uuid not null,
  runtime_id uuid not null,
  area text not null check (area ~ '^[a-z][a-z0-9-]{0,62}$'),
  package text not null check (package ~ '^[a-z0-9][a-z0-9-]{0,99}$'),
  agent text not null check (agent ~ '^[a-z0-9][a-z0-9-]{0,99}$'),
  known_since timestamptz not null,
  last_used_at timestamptz,
  asked_at timestamptz,
  answers boolean,
  took_ms integer check (took_ms >= 0),
  since timestamptz,                               -- since when it answers, or does not
  problem text check (problem ~ '^[a-z][a-z0-9_]{0,59}$'),
  told_at timestamptz not null,
  primary key (org_id, runtime_id, area, package, agent),
  check ((asked_at is null) = (answers is null) and (asked_at is null) = (since is null) and (asked_at is null) = (took_ms is null)),
  foreign key (org_id, runtime_id) references studio_runtimes (org_id, id) on delete cascade
);
alter table studio_runtime_agents enable row level security;
alter table studio_runtime_agents force row level security;
create policy org_isolation on studio_runtime_agents
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on studio_runtime_agents as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on studio_runtime_agents as permissive for select to nexgile_backup using (true);
create policy guest_limit on studio_runtime_agents as restrictive for select to nexgile_app using ((select public.guest_open()));

alter table studio_release_settings add column owners_needed boolean not null default false;

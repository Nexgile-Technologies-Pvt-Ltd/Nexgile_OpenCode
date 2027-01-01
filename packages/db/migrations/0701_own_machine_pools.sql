-- MCH-10 (#2335): pools of the machines that an organisation connected itself, with the rules for who runs there (docs/cloud/own-machines.md, "Pools").
--
-- own_machine_pools: a pool has a name and says which workspaces go to its machines (used_by): "listed", those that hold one of its repositories and those of its
-- people; "all", every one; "asked", only those for which somebody asks for it. A list that became empty, because the people left, is for nobody and not for
-- everybody. only_here: such a workspace runs nowhere else. when_full: a new workspace for which no machine of the pool has room waits, or goes to our cloud.
-- version counts the changes: whoever changes a pool that somebody else changed meanwhile is told. removed_at: its rules hold no longer; the row stays,
-- because a workspace that waited for it says so.
--
-- own_machine_pool_repositories, own_machine_pool_people: the repositories and people of the rule.
--
-- own_machines.pool_id: the pool of the machine; null: none. emptied_at: an administrator stopped everything on it, and nothing starts there until the pause ends.
--
-- workspaces.own_machine_pool_id: the pool that the workspace was made for. As long as own_machine_id is null it waits for a machine of it, and never starts in our
-- cloud: the check refuses it, also to a release that knows no pools.
--
-- workspace_line.blocked_by takes one word more: "machine", a request that waits for a machine of a pool. The release before does not write it, and it comes only
-- once `cloud.own_machines` is on.
--
-- Tenant convention: org_id, row-level security enabled and forced, the org_isolation, platform_roles, backup_read and guest_limit policies, keys and
-- indexes starting with org_id. Expand only: new tables, columns without a default, and checks that allow more.
create table own_machine_pools (
  id uuid not null,
  org_id uuid not null,
  name text not null check (char_length(name) between 1 and 100),
  used_by text not null default 'asked' check (used_by in ('asked', 'listed', 'all')),
  only_here boolean not null default false,
  when_full text not null default 'wait' check (when_full in ('wait', 'cloud')),
  version integer not null default 1 check (version > 0),
  made_by uuid references users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  removed_at timestamptz,
  removed_by uuid references users (id) on delete set null,
  primary key (org_id, id),
  foreign key (org_id) references organizations (id) on delete cascade,
  check (not only_here or (when_full = 'wait' and used_by <> 'asked'))
);
create unique index own_machine_pools_name on own_machine_pools (org_id, lower(name)) where removed_at is null;
create index own_machine_pools_made_by on own_machine_pools (made_by) where made_by is not null;
create index own_machine_pools_removed_by on own_machine_pools (removed_by) where removed_by is not null;

create table own_machine_pool_repositories (
  org_id uuid not null,
  pool_id uuid not null,
  repository_id uuid not null references repositories (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (org_id, pool_id, repository_id),
  foreign key (org_id, pool_id) references own_machine_pools (org_id, id) on delete cascade
);
create index own_machine_pool_repositories_repository on own_machine_pool_repositories (repository_id);

create table own_machine_pool_people (
  org_id uuid not null,
  pool_id uuid not null,
  user_id uuid not null references users (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (org_id, pool_id, user_id),
  foreign key (org_id, pool_id) references own_machine_pools (org_id, id) on delete cascade
);
create index own_machine_pool_people_user on own_machine_pool_people (user_id);

alter table own_machine_pools enable row level security;
alter table own_machine_pools force row level security;
create policy org_isolation on own_machine_pools
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on own_machine_pools as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on own_machine_pools as permissive for select to nexgile_backup using (true);
create policy guest_limit on own_machine_pools as restrictive for select to nexgile_app using ((select public.guest_open()));

alter table own_machine_pool_repositories enable row level security;
alter table own_machine_pool_repositories force row level security;
create policy org_isolation on own_machine_pool_repositories
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on own_machine_pool_repositories as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on own_machine_pool_repositories as permissive for select to nexgile_backup using (true);
create policy guest_limit on own_machine_pool_repositories as restrictive for select to nexgile_app using ((select public.guest_open()));

alter table own_machine_pool_people enable row level security;
alter table own_machine_pool_people force row level security;
create policy org_isolation on own_machine_pool_people
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on own_machine_pool_people as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on own_machine_pool_people as permissive for select to nexgile_backup using (true);
create policy guest_limit on own_machine_pool_people as restrictive for select to nexgile_app using ((select public.guest_open()));

alter table own_machines add column pool_id uuid;
alter table own_machines add column emptied_at timestamptz;
alter table own_machines add constraint own_machines_pool_fkey foreign key (org_id, pool_id) references own_machine_pools (org_id, id) not valid;
alter table own_machines validate constraint own_machines_pool_fkey;
alter table own_machines add constraint own_machines_emptied_check check (emptied_at is null or paused_at is not null) not valid;
alter table own_machines validate constraint own_machines_emptied_check;

alter table workspaces add column own_machine_pool_id uuid;
alter table workspaces add constraint workspaces_own_machine_pool_fkey foreign key (org_id, own_machine_pool_id) references own_machine_pools (org_id, id) not valid;
alter table workspaces add constraint workspaces_own_machine_pool_check check (own_machine_pool_id is null or own_machine_id is not null or desired_state <> 'running') not valid;
alter table workspaces validate constraint workspaces_own_machine_pool_check;

alter table workspace_line drop constraint workspace_line_blocked_by_check;
alter table workspace_line add constraint workspace_line_blocked_by_check check (blocked_by in ('plan', 'capacity', 'turn', 'machine')) not valid;
alter table workspace_line validate constraint workspace_line_blocked_by_check;

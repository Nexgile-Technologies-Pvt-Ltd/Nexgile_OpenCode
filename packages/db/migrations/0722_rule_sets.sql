-- CTL-6 (#2386): named sets of rules (apps/platform-api/src/modules/rule-sets, docs/cloud/rule-sets.md).
--
-- org_rule_sets: a set of the organisation: its name, what it is for, and what differs from the organisation (rules, by the kinds of
--   packages/platform-client/src/schemas/rule-sets.ts). ready: it began as one of the two ready sets. version goes up with each change, so that two people
--   do not overwrite each other.
-- org_rule_set_places: where a set holds: a repository, a group that was made here, a group of the company's directory, a workspace, a scheduled task of a
--   workspace (task, its id there), an automation of Specs, or a door for threads from outside. It goes with what it stands for.
-- workspace_rules_held: which rules the runner of a workspace said that it holds, since when, and the kinds that it is too old to know (unknown).
--
-- They count only where the operator's switch cloud.rule_sets is on; without a row nothing changes for anybody.
--
-- Tenant convention: org_id, row-level security enabled and forced, the org_isolation, platform_roles, backup_read and guest_limit policies.
-- Expand only: three new tables.
create table org_rule_sets (
  org_id uuid not null references organizations(id) on delete cascade,
  id uuid not null,
  name citext not null check (length(name::text) between 1 and 200),
  description text not null default '' check (length(description) <= 1000),
  ready text check (ready in ('strict', 'trying')),
  rules jsonb not null check (jsonb_typeof(rules) = 'object' and octet_length(rules::text) <= 262144),
  version int not null default 1 check (version >= 1),
  created_by uuid references users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_by uuid references users(id) on delete set null,
  updated_at timestamptz not null default now(),
  primary key (org_id, id),
  unique (org_id, name)
);
create index org_rule_sets_created_by_idx on org_rule_sets (created_by) where created_by is not null;
create index org_rule_sets_updated_by_idx on org_rule_sets (updated_by) where updated_by is not null;

create table org_rule_set_places (
  org_id uuid not null references organizations(id) on delete cascade,
  id uuid not null,
  set_id uuid not null,
  repository_id uuid,
  group_id uuid,
  directory_group_id uuid,
  -- The workspace itself, or the one that the scheduled task belongs to.
  workspace_id uuid references workspaces(id) on delete cascade,
  task text check (length(task) between 1 and 100),
  automation_id uuid,
  door text check (length(door) between 1 and 40),
  given_by uuid references users(id) on delete set null,
  given_at timestamptz not null default now(),
  primary key (org_id, id),
  check (num_nonnulls(repository_id, group_id, directory_group_id, workspace_id, automation_id, door) = 1),
  check (task is null or workspace_id is not null),
  foreign key (org_id, set_id) references org_rule_sets (org_id, id) on delete cascade,
  foreign key (org_id, repository_id) references repositories (org_id, id) on delete cascade,
  foreign key (org_id, group_id) references org_groups (org_id, id) on delete cascade,
  foreign key (org_id, directory_group_id) references org_directory_groups (org_id, id) on delete cascade,
  foreign key (org_id, automation_id) references automations (org_id, id) on delete cascade
);
-- One row for each place of a set; and what has a set.
create unique index org_rule_set_places_once on org_rule_set_places (org_id, set_id, coalesce(repository_id, group_id, directory_group_id, workspace_id, automation_id), coalesce(task, door, ''))
  nulls not distinct;
create index org_rule_set_places_repository_idx on org_rule_set_places (org_id, repository_id) where repository_id is not null;
create index org_rule_set_places_group_idx on org_rule_set_places (org_id, group_id) where group_id is not null;
create index org_rule_set_places_directory_idx on org_rule_set_places (org_id, directory_group_id) where directory_group_id is not null;
create index org_rule_set_places_workspace_idx on org_rule_set_places (workspace_id) where workspace_id is not null;
create index org_rule_set_places_automation_idx on org_rule_set_places (org_id, automation_id) where automation_id is not null;
create index org_rule_set_places_door_idx on org_rule_set_places (org_id, door) where door is not null;
create index org_rule_set_places_given_by_idx on org_rule_set_places (given_by) where given_by is not null;

create table workspace_rules_held (
  org_id uuid not null references organizations(id) on delete cascade,
  workspace_id uuid not null references workspaces(id) on delete cascade,
  version text not null check (length(version) between 1 and 100),
  unknown jsonb not null default '[]' check (jsonb_typeof(unknown) = 'array' and octet_length(unknown::text) <= 8192),
  held_at timestamptz not null default now(),
  primary key (org_id, workspace_id)
);
create index workspace_rules_held_workspace_idx on workspace_rules_held (workspace_id);

do $$
declare t text;
begin
  foreach t in array array['org_rule_sets', 'org_rule_set_places', 'workspace_rules_held'] loop
    execute format('alter table %I enable row level security', t);
    execute format('alter table %I force row level security', t);
    execute format('create policy org_isolation on %I using (org_id = nullif(current_setting(''app.org_id'', true), '''')::uuid) with check (org_id = nullif(current_setting(''app.org_id'', true), '''')::uuid)', t);
    execute format('create policy platform_roles on %I as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true)', t);
    execute format('create policy backup_read on %I as permissive for select to nexgile_backup using (true)', t);
    execute format('create policy guest_limit on %I as restrictive for select to nexgile_app using ((select public.guest_open()))', t);
  end loop;
end $$;

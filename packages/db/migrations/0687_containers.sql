-- MCH-5 (#2330): Docker and system packages in a workspace (docs/cloud/docker-in-a-workspace.md, apps/platform-api/src/containers, ADR 0050).
--
-- org_containers: what an organisation set: whether its workspaces have Docker, and what it may use of a workspace's memory and disk. No row: the
-- usual, which is on. `version` is for whoever changes it at the same time as somebody else.
--
-- workspace_containers: what a workspace said last of the machine it runs on: whether that can have Docker, and why not.
--
-- workspace_container_days: what Docker and the system packages of a workspace used on a day (UTC): for how long Docker ran, and the most that it took
-- of the memory and of the disk. The machines of a workspace's threads count to the workspace. The rows of a workspace that was deleted go with it, and
-- all of them after 25 months, like every number of the usage page (usage.retention).
--
-- Tenant convention: org_id, row-level security enabled and forced, the org_isolation, platform_roles, backup_read and guest_limit policies. Expand only.
create table org_containers (
  org_id uuid primary key references organizations (id) on delete cascade,
  is_on boolean not null,
  memory_mb integer not null check (memory_mb between 512 and 16384),
  disk_gb integer not null check (disk_gb between 2 and 200),
  version integer not null check (version >= 1),
  updated_by uuid references users (id) on delete set null,
  updated_at timestamptz not null
);
create index org_containers_updated_by_idx on org_containers (updated_by) where updated_by is not null;

create table workspace_containers (
  workspace_id uuid primary key references workspaces (id) on delete cascade,
  org_id uuid not null references organizations (id) on delete cascade,
  can boolean not null,
  reason text check (char_length(reason) between 1 and 500),
  told_at timestamptz not null,
  check (can = (reason is null))
);
create index workspace_containers_org_idx on workspace_containers (org_id, told_at);

create table workspace_container_days (
  org_id uuid not null references organizations (id) on delete cascade,
  workspace_id uuid not null references workspaces (id) on delete cascade,
  day date not null,
  seconds bigint not null check (seconds >= 0),
  memory_bytes bigint not null check (memory_bytes >= 0),
  disk_bytes bigint not null check (disk_bytes >= 0),
  packages integer not null check (packages >= 0),
  packages_bytes bigint not null check (packages_bytes >= 0),
  primary key (org_id, workspace_id, day)
);
create index workspace_container_days_workspace_idx on workspace_container_days (workspace_id);
create index workspace_container_days_day_idx on workspace_container_days (day);

do $$
declare
  t text;
begin
  foreach t in array array['org_containers', 'workspace_containers', 'workspace_container_days'] loop
    execute format('alter table %I enable row level security', t);
    execute format('alter table %I force row level security', t);
    execute format('create policy org_isolation on %I using (org_id = nullif(current_setting(''app.org_id'', true), '''')::uuid) with check (org_id = nullif(current_setting(''app.org_id'', true), '''')::uuid)', t);
    execute format('create policy platform_roles on %I as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true)', t);
    execute format('create policy backup_read on %I as permissive for select to nexgile_backup using (true)', t);
    execute format('create policy guest_limit on %I as restrictive for select to nexgile_app using ((select public.guest_open()))', t);
  end loop;
end
$$;

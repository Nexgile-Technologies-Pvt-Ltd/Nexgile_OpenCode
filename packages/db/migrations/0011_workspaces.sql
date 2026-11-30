-- PLT-07: workspaces and their runners (apps/platform-api/src/modules/runners, docs/cloud/workspaces-and-runners.md).
--
-- A workspace is one isolated runner with its own volume and the repositories attached to it. The API only sets
-- `desired_state`; the reconciler (worker role) moves `state` towards it through a RunnerProvider and records every
-- transition in workspace_events. Every start is a new runner instance (runner_instances, metered by PLT-11).
--
-- workspaces, workspace_repositories, workspace_access, runner_instances and workspace_events follow the tenant
-- convention. Finding the workspaces that need the reconciler across organisations is the system task
-- runner.reconcile. platform_settings is global (GLOBAL_TABLES.md): settings of the whole platform such as the runner
-- image OPS-03's rollout writes; the request role has no grant, the reconciler reads it through runner.reconcile and
-- operators write it through settings.write (apps/platform-api/src/SYSTEM_DB_USES.md).

create table workspaces (
  id uuid primary key,
  org_id uuid not null references organizations(id),
  name text not null check (length(name) between 1 and 80),
  owner_user_id uuid not null references users(id),
  kind text not null default 'interactive' check (kind in ('interactive', 'specs_agent')),
  -- Set for kind 'specs_agent' (SAG-01); SPC-01 may add the foreign key.
  spec_project_id uuid,
  -- The earliest scheduled wake the runner asked for (PLT-15 heartbeat `nextWakeAt`, RUN-08).
  next_wake_at timestamptz,
  resource_class text not null default 'small' check (resource_class in ('small', 'medium', 'large')),
  idle_stop_minutes int not null default 30 check (idle_stop_minutes between 5 and 240),
  -- IANA name (RUN-08 step 9); passed to the runner as TZ.
  time_zone text not null default 'UTC' check (length(time_zone) between 1 and 64),
  desired_state text not null default 'running' check (desired_state in ('running', 'stopped', 'deleted')),
  -- Why desired_state was last set (connect, api_start, api_stop, scheduled, idle, …): the reason of the next transition.
  desired_reason text check (length(desired_reason) <= 64),
  state text not null default 'pending' check (state in ('pending', 'provisioning', 'starting', 'running', 'stopping', 'stopped', 'failed', 'deleting', 'deleted')),
  state_reason text check (length(state_reason) <= 64),
  state_changed_at timestamptz not null default now(),
  provider text not null check (length(provider) between 1 and 64),
  provider_ref text check (length(provider_ref) <= 512),
  volume_ref text check (length(volume_ref) <= 512),
  image text check (length(image) <= 512),
  last_active_at timestamptz,
  restart_count int not null default 0,
  -- Provider calls that failed in a row and when the reconciler may try again (15 s, 30 s, 60 s, then every 5 minutes),
  -- shared by every platform-api instance; reset by the next transition.
  provider_errors int not null default 0,
  retry_at timestamptz,
  created_at timestamptz not null default now(),
  deleted_at timestamptz,
  check ((kind = 'specs_agent') = (spec_project_id is not null))
);
create index workspaces_org_id_created_at_idx on workspaces (org_id, created_at desc, id desc) where state <> 'deleted';
create index workspaces_reconcile_idx on workspaces (state_changed_at) where state <> 'deleted';
alter table workspaces enable row level security;
alter table workspaces force row level security;
create policy org_isolation on workspaces
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);

-- The repositories a workspace checks out, in order (1 to 5 for an interactive workspace, 0 to 5 for an agent's).
create table workspace_repositories (
  workspace_id uuid not null references workspaces(id),
  org_id uuid not null,
  repository_id uuid not null references repositories(id),
  position int not null check (position between 0 and 99),
  primary key (workspace_id, repository_id)
);
create index workspace_repositories_org_id_repository_id_idx on workspace_repositories (org_id, repository_id);
alter table workspace_repositories enable row level security;
alter table workspace_repositories force row level security;
create policy org_isolation on workspace_repositories
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);

-- Who may connect (D11): the owner, and the members the owner added as editor or viewer. A specs_agent workspace has
-- no rows here: nobody connects to it.
create table workspace_access (
  workspace_id uuid not null references workspaces(id),
  org_id uuid not null,
  user_id uuid not null references users(id),
  role text not null check (role in ('owner', 'editor', 'viewer')),
  added_by uuid,
  created_at timestamptz not null default now(),
  primary key (workspace_id, user_id)
);
create unique index workspace_access_one_owner_key on workspace_access (workspace_id) where role = 'owner';
create index workspace_access_org_id_user_id_idx on workspace_access (org_id, user_id);
alter table workspace_access enable row level security;
alter table workspace_access force row level security;
create policy org_isolation on workspace_access
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);

-- One row per runner a workspace ran (every start and wake is a new instance). The row is committed before the
-- provider's create, and at most one instance of a workspace is active (stopped_at null) at a time, so two
-- reconcilers can never create two runners for one workspace.
create table runner_instances (
  id uuid primary key,
  org_id uuid not null,
  workspace_id uuid not null references workspaces(id),
  provider_ref text check (length(provider_ref) <= 512),
  resource_class text not null check (resource_class in ('small', 'medium', 'large')),
  image text not null check (length(image) between 1 and 512),
  created_at timestamptz not null default now(),
  started_at timestamptz,
  ready_at timestamptz,
  last_heartbeat_at timestamptz,
  stopped_at timestamptz,
  stop_reason text check (length(stop_reason) <= 64),
  exit_code int
);
create unique index runner_instances_active_key on runner_instances (workspace_id) where stopped_at is null;
create index runner_instances_org_id_workspace_id_idx on runner_instances (org_id, workspace_id, created_at desc);
alter table runner_instances enable row level security;
alter table runner_instances force row level security;
create policy org_isolation on runner_instances
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);

-- Every state transition of a workspace (GET …/workspaces/:id/events). `actor_id` holds user ids only.
create table workspace_events (
  id uuid primary key,
  org_id uuid not null,
  workspace_id uuid not null,
  at timestamptz not null default now(),
  from_state text check (length(from_state) <= 32),
  to_state text check (length(to_state) <= 32),
  reason text check (length(reason) <= 64),
  actor_type text check (length(actor_type) <= 32),
  actor_id text check (length(actor_id) <= 200)
);
create index workspace_events_org_id_workspace_id_at_idx on workspace_events (org_id, workspace_id, at desc, id desc);
alter table workspace_events enable row level security;
alter table workspace_events force row level security;
create policy org_isolation on workspace_events
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);

-- Settings of the whole platform (global). `value` is checked by the setting's schema before it is written
-- (apps/platform-api/scripts/settings.ts); `updated_by` names the operator or job that wrote it.
create table platform_settings (
  key text primary key check (key ~ '^[a-z][a-z0-9_]{0,62}$'),
  value jsonb not null,
  updated_at timestamptz not null default now(),
  updated_by text not null check (length(updated_by) between 1 and 200)
);
revoke all on platform_settings from nexgile_app;

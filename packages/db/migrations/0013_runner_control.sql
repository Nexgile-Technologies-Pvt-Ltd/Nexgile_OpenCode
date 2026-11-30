-- PLT-15: the runner control channel (apps/platform-api/src/modules/runners/credentials.ts, control.ts,
-- docs/cloud/runner-control-channel.md).
--
-- Every runner instance (PLT-07's runner_instances) gets its own credentials: a single-use bootstrap token the
-- provider hands to the runner at start, and the session tokens `register` and `refresh` give in exchange. Only the
-- SHA-256 of a token is stored. The runner then reports its state every 30 seconds (runner_heartbeats, one row per
-- instance), sends events (runner_events, kept 30 days) and lists the pull requests and GitHub events it waits for
-- (runner_watches), so a stopped workspace can be woken for them.
--
-- Every table follows the tenant convention. A token arrives before its organisation is known, so finding a
-- credential by its hash is the system task runner.auth (apps/platform-api/src/SYSTEM_DB_USES.md); everything after
-- that runs in Db.withOrg of the credential's organisation. Children name their runner instance by (org_id, id), so a
-- row can only ever point at an instance of its own organisation (foreign-key checks bypass row-level security).
-- No table here has a foreign key to workspaces: the reconciler holds the workspace row FOR UPDATE while the
-- bootstrap row is written in a transaction of its own, and a key share lock on it would wait for that.

create unique index runner_instances_org_id_id_key on runner_instances (org_id, id);

create table runner_credentials (
  id uuid primary key,
  org_id uuid not null,
  workspace_id uuid not null,
  runner_instance_id uuid not null,
  kind text not null check (kind in ('bootstrap', 'session')),
  -- SHA-256 of the token (`nrb_…` or `nrs_…`); the token itself is never stored.
  token_hash bytea not null unique check (length(token_hash) = 32),
  expires_at timestamptz not null,
  -- bootstrap: when `register` spent it (single use).
  used_at timestamptz,
  -- When it stops working: at once when its instance stops, 60 s after a refresh for the session token it replaced.
  revoked_at timestamptz,
  created_at timestamptz not null default now(),
  foreign key (org_id, runner_instance_id) references runner_instances (org_id, id)
);
create index runner_credentials_org_id_runner_instance_id_idx on runner_credentials (org_id, runner_instance_id);
create index runner_credentials_expires_at_idx on runner_credentials (expires_at);
alter table runner_credentials enable row level security;
alter table runner_credentials force row level security;
create policy org_isolation on runner_credentials
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);

-- The latest heartbeat of each runner instance (RunnerHeartbeat of @nexgile/platform-client/internal).
create table runner_heartbeats (
  runner_instance_id uuid primary key,
  org_id uuid not null,
  workspace_id uuid not null,
  at timestamptz not null,
  state text not null check (state in ('ready', 'busy', 'draining', 'stopping')),
  busy boolean not null,
  busy_reasons text[] not null default '{}' check (cardinality(busy_reasons) <= 20),
  idle_since timestamptz,
  active_clients int not null check (active_clients >= 0),
  busy_sessions int not null check (busy_sessions >= 0),
  last_activity_at timestamptz,
  uptime_seconds bigint not null check (uptime_seconds >= 0),
  next_wake_at timestamptz,
  disk_full boolean not null,
  -- When the instance's one `runner.warning` activity for a full disk was written.
  disk_warning_at timestamptz,
  credential_key_id text check (length(credential_key_id) <= 64),
  version text not null check (length(version) <= 64),
  foreign key (org_id, runner_instance_id) references runner_instances (org_id, id)
);
create index runner_heartbeats_org_id_workspace_id_idx on runner_heartbeats (org_id, workspace_id);
alter table runner_heartbeats enable row level security;
alter table runner_heartbeats force row level security;
create policy org_isolation on runner_heartbeats
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);

-- Events a runner sent (RUNNER_EVENT_TYPES): titles, ids and counts, never message or tool content. An event's id
-- is its idempotency key within its workspace. Kept 30 days, so sinks added later can backfill.
create table runner_events (
  id uuid not null,
  org_id uuid not null,
  workspace_id uuid not null,
  runner_instance_id uuid not null,
  type text not null check (length(type) between 1 and 64),
  at timestamptz not null,
  received_at timestamptz not null default now(),
  -- Kept only when that person may connect to the workspace (workspace.connect); null otherwise.
  user_id uuid,
  payload jsonb not null,
  primary key (workspace_id, id),
  foreign key (org_id, runner_instance_id) references runner_instances (org_id, id)
);
create index runner_events_org_id_workspace_id_at_idx on runner_events (org_id, workspace_id, at desc);
create index runner_events_received_at_idx on runner_events (received_at);
alter table runner_events enable row level security;
alter table runner_events force row level security;
create policy org_isolation on runner_events
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);

-- What a workspace's runner waits for on GitHub (the heartbeat's watchedPullRequests and githubTriggers), replaced at
-- each heartbeat that changes them: a matching event wakes the workspace when it is stopped.
create table runner_watches (
  org_id uuid not null,
  workspace_id uuid not null,
  kind text not null check (kind in ('pull_request', 'github_trigger')),
  -- `owner/name`, lower case.
  repo text not null check (length(repo) between 1 and 200),
  number int,
  event text check (length(event) between 1 and 60),
  check ((kind = 'pull_request') = (number is not null)),
  check ((kind = 'github_trigger') = (event is not null))
);
create unique index runner_watches_key on runner_watches (workspace_id, kind, repo, coalesce(number, 0), coalesce(event, ''));
create index runner_watches_org_id_repo_idx on runner_watches (org_id, repo);
alter table runner_watches enable row level security;
alter table runner_watches force row level security;
create policy org_isolation on runner_watches
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);

-- DOR-2 (#2307): the API for threads (docs/cloud/api-threads.md, apps/platform-api/src/cowork/threads/api).
--
-- api_token_workspaces: the workspaces that a service token may use for threads. named_by: the administrator who named them and works in
--   them: the token's threads have that person's rights there, and without that person the token has none, so its rows go with them.
-- cowork_callback_hosts: the hosts of callers that may hear of changes, as an administrator allowed them; host has its port when that is
--   not 443. secret_encrypted: signs each call, shown once; secret_ends: its last four characters. old_secret_encrypted: the one of
--   before, which signs too until old_secret_until.
-- cowork_thread_callbacks: the caller's address of a thread, encrypted since it may hold a key of theirs. sending_until: a program sends
--   its changes now, so that they go one after the other.
-- cowork_thread_calls: each change that such an address hears of, n in their order. id is its webhook-id, the same at each try. It holds no
--   text of the thread: the call reads the thread when it is sent. tries: when, and what the address answered. next_at: the next try.
--
-- Tenant convention: org_id, row-level security enabled and forced, the org_isolation, platform_roles and backup_read policies,
-- indexes starting with org_id. The address and the calls go with their thread. Expand only.
create table api_token_workspaces (
  org_id uuid not null references organizations(id) on delete cascade,
  token_id uuid not null references api_tokens(id) on delete cascade,
  workspace_id uuid not null references workspaces(id) on delete cascade,
  named_by uuid not null references users(id) on delete cascade,
  named_at timestamptz not null default now(),
  primary key (org_id, token_id, workspace_id)
);
create index api_token_workspaces_token_idx on api_token_workspaces (token_id);
create index api_token_workspaces_workspace_idx on api_token_workspaces (workspace_id);
create index api_token_workspaces_named_by_idx on api_token_workspaces (named_by);
alter table api_token_workspaces enable row level security;
alter table api_token_workspaces force row level security;
create policy org_isolation on api_token_workspaces
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on api_token_workspaces as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on api_token_workspaces as permissive for select to nexgile_backup using (true);

create table cowork_callback_hosts (
  id uuid primary key,
  org_id uuid not null references organizations(id) on delete cascade,
  host text not null check (host ~ '^[a-z0-9.:\[\]-]{1,255}$'),
  secret_encrypted bytea not null check (octet_length(secret_encrypted) between 1 and 1024),
  secret_ends text not null check (char_length(secret_ends) = 4),
  old_secret_encrypted bytea check (octet_length(old_secret_encrypted) between 1 and 1024),
  old_secret_until timestamptz,
  added_by uuid references users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check ((old_secret_encrypted is null) = (old_secret_until is null)),
  unique (org_id, id),
  unique (org_id, host)
);
create index cowork_callback_hosts_added_by_idx on cowork_callback_hosts (added_by) where added_by is not null;
alter table cowork_callback_hosts enable row level security;
alter table cowork_callback_hosts force row level security;
create policy org_isolation on cowork_callback_hosts
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on cowork_callback_hosts as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on cowork_callback_hosts as permissive for select to nexgile_backup using (true);

create table cowork_thread_callbacks (
  org_id uuid not null,
  thread_id uuid not null,
  -- Null once the host was taken away: nothing is sent any more, and the list of its calls stays.
  host_id uuid,
  host text not null check (host ~ '^[a-z0-9.:\[\]-]{1,255}$'),
  url_encrypted bytea not null check (octet_length(url_encrypted) between 1 and 8192),
  sending_until timestamptz,
  created_at timestamptz not null default now(),
  primary key (org_id, thread_id),
  foreign key (org_id, thread_id) references cowork_threads (org_id, id) on delete cascade,
  foreign key (org_id, host_id) references cowork_callback_hosts (org_id, id) on delete set null (host_id)
);
create index cowork_thread_callbacks_host_idx on cowork_thread_callbacks (org_id, host_id) where host_id is not null;
alter table cowork_thread_callbacks enable row level security;
alter table cowork_thread_callbacks force row level security;
create policy org_isolation on cowork_thread_callbacks
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on cowork_thread_callbacks as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on cowork_thread_callbacks as permissive for select to nexgile_backup using (true);

create table cowork_thread_calls (
  id uuid primary key,
  org_id uuid not null,
  thread_id uuid not null,
  n integer not null check (n >= 1),
  from_state text not null check (from_state in ('queued', 'starting', 'working', 'needs_you', 'finished', 'failed', 'stopped')),
  to_state text not null check (to_state in ('queued', 'starting', 'working', 'needs_you', 'finished', 'failed', 'stopped')),
  changed text[] not null check (cardinality(changed) between 1 and 20),
  version integer not null check (version >= 1),
  state text not null default 'waiting' check (state in ('waiting', 'taken', 'given_up')),
  tries jsonb not null default '[]' check (jsonb_typeof(tries) = 'array' and octet_length(tries::text) <= 16384),
  next_at timestamptz,
  created_at timestamptz not null default now(),
  ended_at timestamptz,
  check ((state = 'waiting') = (next_at is not null)),
  check ((state = 'waiting') = (ended_at is null)),
  unique (org_id, thread_id, n),
  foreign key (org_id, thread_id) references cowork_thread_callbacks (org_id, thread_id) on delete cascade
);
create index cowork_thread_calls_due_idx on cowork_thread_calls (org_id, thread_id, next_at) where state = 'waiting';
create index cowork_thread_calls_newest_idx on cowork_thread_calls (org_id, created_at desc, id desc);
alter table cowork_thread_calls enable row level security;
alter table cowork_thread_calls force row level security;
create policy org_isolation on cowork_thread_calls
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on cowork_thread_calls as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on cowork_thread_calls as permissive for select to nexgile_backup using (true);

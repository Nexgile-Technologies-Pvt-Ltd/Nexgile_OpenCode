-- WEB-17: an organisation's AI settings for its cloud workspaces (docs/cloud/organisation-ai.md).
--
-- `org_ai_connections`: API-key connections an admin adds once and that runners of the workspaces in scope set up as
-- `org-<slug>`. The key is encrypted with the organisation's data key (PLT-09, label `org-ai-connection`, the row id as
-- the value's id) and kept in `key_ciphertext` as one byte string (format 1, key version, IV, tag, ciphertext:
-- `packEncrypted`); it is decrypted only for a runner's `GET /internal/v1/runner/ai-settings` answer. `key_last4` is
-- what owners and admins see of it. `version` starts at 1 and grows with each change of the row (the page sends it
-- back as `expectedVersion`).
--
-- `org_ai_connection_workspaces`: the workspaces of a connection whose `workspace_scope` is `selected`.
--
-- `org_ai_policies`: the policies every cloud workspace of the organisation follows. A null list is not managed, an
-- empty one allows nothing (as the engine's managed settings read them). `version` is the policy's own, for
-- `expectedVersion`.
--
-- `org_ai_settings`: one counter an organisation, `version`, raised in the transaction of every change of the above;
-- the heartbeat answers it as `aiSettingsVersion`, and a runner fetches its settings again when it differs.
--
-- `runner_deliveries` gets the kind `ai_settings`: `ai_connection.delivered` is written once per runner instance and
-- version.

create table org_ai_connections (
  id uuid primary key,
  org_id uuid not null references organizations(id) on delete cascade,
  slug text not null check (slug ~ '^[a-z0-9][a-z0-9-]{0,39}$'),
  name text not null check (length(name) between 1 and 100),
  provider_type text not null check (provider_type in ('anthropic', 'pi', 'pi_compat')),
  preset_id text not null check (preset_id ~ '^[a-z0-9][a-z0-9-]{0,63}$'),
  base_url text check (length(base_url) between 1 and 2048),
  models jsonb not null default '[]' check (jsonb_typeof(models) = 'array' and jsonb_array_length(models) <= 100),
  default_model text check (length(default_model) between 1 and 200),
  key_ciphertext bytea not null,
  key_last4 text not null check (length(key_last4) <= 4),
  workspace_scope text not null default 'all' check (workspace_scope in ('all', 'selected')),
  version int not null default 1 check (version >= 1),
  created_by uuid references users(id) on delete set null,
  updated_by uuid references users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (org_id, slug)
);
alter table org_ai_connections enable row level security;
alter table org_ai_connections force row level security;
create policy org_isolation on org_ai_connections
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);

create table org_ai_connection_workspaces (
  org_id uuid not null references organizations(id) on delete cascade,
  connection_id uuid not null references org_ai_connections(id) on delete cascade,
  workspace_id uuid not null references workspaces(id) on delete cascade,
  primary key (connection_id, workspace_id)
);
create index org_ai_connection_workspaces_org_idx on org_ai_connection_workspaces (org_id, workspace_id);
alter table org_ai_connection_workspaces enable row level security;
alter table org_ai_connection_workspaces force row level security;
create policy org_isolation on org_ai_connection_workspaces
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);

create table org_ai_policies (
  org_id uuid primary key references organizations(id) on delete cascade,
  allowed_models text[] check (cardinality(allowed_models) <= 100),
  allowed_mcp_servers text[] check (cardinality(allowed_mcp_servers) <= 100),
  default_permission_mode text check (default_permission_mode in ('safe', 'ask', 'accept-edits', 'guarded', 'allow-all')),
  allow_workspace_connections boolean not null default true,
  default_connection_slug text check (default_connection_slug ~ '^[a-z0-9][a-z0-9-]{0,39}$'),
  version int not null default 1 check (version >= 1),
  updated_by uuid references users(id) on delete set null,
  updated_at timestamptz not null default now()
);
alter table org_ai_policies enable row level security;
alter table org_ai_policies force row level security;
create policy org_isolation on org_ai_policies
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);

create table org_ai_settings (
  org_id uuid primary key references organizations(id) on delete cascade,
  version int not null check (version >= 1),
  updated_at timestamptz not null default now()
);
alter table org_ai_settings enable row level security;
alter table org_ai_settings force row level security;
create policy org_isolation on org_ai_settings
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);

alter table runner_deliveries drop constraint runner_deliveries_kind_check;
alter table runner_deliveries add constraint runner_deliveries_kind_check check (kind in ('secrets', 'ai_settings'));

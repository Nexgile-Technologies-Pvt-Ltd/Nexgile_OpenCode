-- PLT-09: secrets and key management (apps/platform-api/src/modules/keys, docs/cloud/secrets-and-keys.md).
--
-- The key hierarchy: the master key (PLATFORM_MASTER_KEY, never stored here) wraps each organisation's data keys
-- (org_keys) and the platform's signing keys (signing_keys); an organisation's data key encrypts its secrets and its
-- workspaces' runner protector keys (workspace_keys). Every encrypted value is AES-256-GCM with a random 12-byte IV
-- and associated data naming its row (`secret:<orgId>:<secretId>:<keyVersion>`, ...), so a ciphertext copied to
-- another row or organisation fails to decrypt. No column holds a value or a key in the clear.
--
-- org_keys, secrets and workspace_keys follow the tenant convention. signing_keys is global (GLOBAL_TABLES.md): only
-- Db.system('keys.signing') reaches it, and the request role has no grant on it. Finding rows by master key id
-- across organisations (the startup check, `keys.ts rotate-master` and `verify`) is the system task keys.master
-- (apps/platform-api/src/SYSTEM_DB_USES.md).
--
-- Times that rules depend on (expiry, activation, retirement) are written by the service from its own clock, so
-- tests can move it; no rule here reads now().

-- An organisation's data keys (DEK), one row per version, wrapped with the master key (`kek_id` names which one:
-- the first 8 hex characters of its SHA-256 for the local provider). The current version is the highest one not
-- retired; `keys.ts rotate-org` adds a version, re-encrypts, then retires the old one.
create table org_keys (
  org_id uuid not null references organizations(id),
  version int not null check (version >= 1),
  kek_id text not null check (length(kek_id) between 1 and 256),
  wrapped bytea not null check (length(wrapped) between 1 and 4096),
  iv bytea not null check (length(iv) <= 64),
  tag bytea not null check (length(tag) <= 64),
  created_at timestamptz not null default now(),
  retired_at timestamptz,
  primary key (org_id, version)
);
-- rotate-master and the startup check look rows up by master key id.
create index org_keys_kek_id_idx on org_keys (kek_id);
alter table org_keys enable row level security;
alter table org_keys force row level security;
create policy org_isolation on org_keys
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);

-- Secrets of an organisation (scope org, workspace_id null) or of one workspace. The value is write-only: the API
-- returns metadata and `value_hint` (the last 4 characters of a value of at least 16) only.
create table secrets (
  id uuid primary key,
  org_id uuid not null references organizations(id),
  scope text not null check (scope in ('org', 'workspace')),
  workspace_id uuid,
  name text not null check (length(name) between 1 and 128),
  kind text not null check (kind in ('env', 'git_token', 'provider_key', 'mcp_secret', 'webhook_secret')),
  share_with_workspaces boolean not null default false,
  ciphertext bytea not null check (length(ciphertext) between 1 and 65536),
  iv bytea not null check (length(iv) = 12),
  tag bytea not null check (length(tag) = 16),
  key_version int not null,
  value_hint text check (length(value_hint) = 4),
  created_by uuid not null references users(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  last_used_at timestamptz,
  expires_at timestamptz,
  check ((scope = 'org') = (workspace_id is null)),
  check (scope = 'org' or not share_with_workspaces),
  -- `nulls not distinct`: an organisation secret (workspace_id null) is unique by name too.
  unique nulls not distinct (org_id, scope, workspace_id, name)
);
-- rotate-org re-encrypts an organisation's rows by key version.
create index secrets_org_id_key_version_idx on secrets (org_id, key_version);
alter table secrets enable row level security;
alter table secrets force row level security;
create policy org_isolation on secrets
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);

-- The runner protector key of each workspace (RUN-04 encrypts the runner's credentials.enc with it): 32 random bytes
-- per version, wrapped with the organisation's data key `key_version`. The current version is the highest one not
-- retired; the retired ones are handed out as `previous` so the runner can re-encrypt its file on boot.
create table workspace_keys (
  org_id uuid not null references organizations(id),
  workspace_id uuid not null,
  version int not null check (version >= 1),
  wrapped bytea not null check (length(wrapped) = 32),
  iv bytea not null check (length(iv) = 12),
  tag bytea not null check (length(tag) = 16),
  key_version int not null,
  created_at timestamptz not null default now(),
  retired_at timestamptz,
  primary key (workspace_id, version)
);
create index workspace_keys_org_id_key_version_idx on workspace_keys (org_id, key_version);
alter table workspace_keys enable row level security;
alter table workspace_keys force row level security;
create policy org_isolation on workspace_keys
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);

-- The platform's Ed25519 signing keys (runner access tokens, platform calls). The private key (PKCS#8) is wrapped
-- with the master key; `public_jwk` is published at GET /internal/v1/jwks.json from creation until `retire_after`.
-- A key signs from `active_from` until the next key's `active_from` (published 24 hours ahead); `retire_after` is
-- 9999-12-31 for the newest key and the next key's `active_from` plus one hour once a rotation is scheduled.
create table signing_keys (
  kid text primary key check (kid ~ '^[A-Za-z0-9_-]{16,64}$'),
  alg text not null check (alg = 'EdDSA'),
  public_jwk jsonb not null,
  private_wrapped bytea not null check (length(private_wrapped) between 1 and 4096),
  iv bytea not null check (length(iv) <= 64),
  tag bytea not null check (length(tag) <= 64),
  kek_id text not null check (length(kek_id) between 1 and 256),
  created_at timestamptz not null default now(),
  active_from timestamptz not null,
  retire_after timestamptz not null,
  check (retire_after > active_from)
);
create index signing_keys_kek_id_idx on signing_keys (kek_id);
create index signing_keys_active_from_idx on signing_keys (active_from);
revoke all on signing_keys from nexgile_app;

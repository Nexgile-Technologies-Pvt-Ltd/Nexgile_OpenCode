-- HND-06: the OAuth 2.1 authorization server for MCP clients and the desktop app (apps/platform-api/src/modules/oauth,
-- docs/cloud/oauth.md).
--
-- These rows belong to a person, or to no one (a client that registered itself), never to an organisation: they have
-- no `org_id` and are listed in GLOBAL_TABLES.md. Organisation access is never stored here; every call with a token is
-- authorised by PLT-04 again.
--
-- - `oauth_clients`: the clients. `id` is `ngc_` + 22 base64url characters for a registered client, the URL of its
--   document for a client ID metadata document, and a fixed name for a first-party client (`nexgile-desktop-cloud`,
--   seeded below). `allowed_resources` and every `resources` column hold paths of PLATFORM_PUBLIC_URL (`/mcp`,
--   `/api`), so the rows do not change with the public URL. Written only through `Db.system('oauth.clients')`; the
--   request role may read the columns the consent page and Connected apps show (never the registering address).
--   `last_used_at` is the last time one of its grants was made, used or ended: the clock of `oauth.cleanup`, which
--   outlives grant rows deleted 30 days after they were revoked.
-- - `oauth_requests`: an authorization request between authorize and the person's decision (10 minutes). Made before
--   anyone is signed in (`Db.system('oauth.clients')`), then claimed by the first person who opens it: row-level
--   security shows a signed-in person their own requests and the unclaimed ones, and lets them write only their own.
-- - `oauth_grants`: what a person allowed a client (one live grant per person and client; the union of what they
--   allowed). Row-level security on `user_id` (consent and Connected apps run in `Db.withUser`).
-- - `oauth_codes`, `oauth_tokens`: only SHA-256 hashes of codes (60 seconds, single use) and tokens. The consent
--   decision may insert a code in the person's transaction; everything else goes through `Db.system('oauth.verify')`.
--   `scopes` may be narrower than the grant's (Allow read only, a refresh asking for less). Each code exchange starts a
--   token family (`family_id`, kept on the code too, so a second use of the code finds what the first one issued).
--
-- Every row of a person goes with their account (cascades; OPS-07's deletion step `oauth.person` revokes first), and
-- the daily `oauth.cleanup` job deletes clients nobody uses and rows long expired.

create table oauth_clients (
  id text primary key check (length(id) between 1 and 200),
  kind text not null check (kind in ('first_party', 'registered', 'metadata_document')),
  client_name text not null check (length(client_name) between 1 and 100),
  client_uri text check (length(client_uri) <= 2048),
  software_id text check (length(software_id) <= 200),
  software_version text check (length(software_version) <= 100),
  redirect_uris text[] not null check (cardinality(redirect_uris) between 1 and 10),
  allowed_resources text[] not null check (cardinality(allowed_resources) between 1 and 10),
  metadata_expires_at timestamptz,
  registered_ip inet,
  created_at timestamptz not null default now(),
  last_used_at timestamptz,
  disabled_at timestamptz
);
create index oauth_clients_created_at_idx on oauth_clients (created_at) where kind <> 'first_party';
revoke all on oauth_clients from nexgile_app;
grant select (id, kind, client_name, client_uri, redirect_uris, allowed_resources, disabled_at) on oauth_clients to nexgile_app;

create table oauth_requests (
  id uuid primary key,
  client_id text not null references oauth_clients(id) on delete cascade,
  user_id uuid references users(id) on delete cascade,
  redirect_uri text not null check (length(redirect_uri) <= 2048),
  scopes text[] not null,
  resources text[] not null,
  state text check (length(state) <= 1024),
  code_challenge text not null check (length(code_challenge) between 43 and 128),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  decided_at timestamptz,
  decision text check (decision in ('allow', 'deny')),
  check ((decision is null) = (decided_at is null))
);
create index oauth_requests_user_id_idx on oauth_requests (user_id);
create index oauth_requests_client_id_idx on oauth_requests (client_id);
create index oauth_requests_expires_at_idx on oauth_requests (expires_at);
alter table oauth_requests enable row level security;
alter table oauth_requests force row level security;
create policy user_isolation on oauth_requests
  using (nullif(current_setting('app.user_id', true), '') is not null
         and (user_id is null or user_id = nullif(current_setting('app.user_id', true), '')::uuid))
  with check (user_id = nullif(current_setting('app.user_id', true), '')::uuid);
revoke insert, delete, truncate on oauth_requests from nexgile_app;

create table oauth_grants (
  id uuid primary key,
  user_id uuid not null references users(id) on delete cascade,
  client_id text not null references oauth_clients(id) on delete cascade,
  scopes text[] not null,
  resources text[] not null,
  last_client_info jsonb check (last_client_info is null or (jsonb_typeof(last_client_info) = 'object' and octet_length(last_client_info::text) <= 2048)),
  created_at timestamptz not null default now(),
  last_used_at timestamptz,
  revoked_at timestamptz,
  revoked_reason text check (length(revoked_reason) <= 64),
  check ((revoked_at is null) = (revoked_reason is null))
);
-- One live grant per person and client; also the index of a person's live grants (Connected apps, the 50 limit).
create unique index oauth_grants_live_key on oauth_grants (user_id, client_id) where revoked_at is null;
create index oauth_grants_user_id_idx on oauth_grants (user_id);
create index oauth_grants_client_id_idx on oauth_grants (client_id);
alter table oauth_grants enable row level security;
alter table oauth_grants force row level security;
create policy user_isolation on oauth_grants
  using (user_id = nullif(current_setting('app.user_id', true), '')::uuid)
  with check (user_id = nullif(current_setting('app.user_id', true), '')::uuid);
revoke delete, truncate on oauth_grants from nexgile_app;

create table oauth_codes (
  code_hash bytea primary key check (length(code_hash) = 32),
  request_id uuid not null references oauth_requests(id) on delete cascade,
  grant_id uuid not null references oauth_grants(id) on delete cascade,
  scopes text[] not null,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  used_at timestamptz,
  family_id uuid
);
create index oauth_codes_request_id_idx on oauth_codes (request_id);
create index oauth_codes_grant_id_idx on oauth_codes (grant_id);
create index oauth_codes_expires_at_idx on oauth_codes (expires_at);
revoke all on oauth_codes from nexgile_app;
grant insert on oauth_codes to nexgile_app;

create table oauth_tokens (
  token_hash bytea primary key check (length(token_hash) = 32),
  grant_id uuid not null references oauth_grants(id) on delete cascade,
  kind text not null check (kind in ('access', 'refresh')),
  resource text check (length(resource) <= 64),
  scopes text[] not null,
  family_id uuid not null,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  absolute_expires_at timestamptz,
  rotated_at timestamptz,
  revoked_at timestamptz
);
create index oauth_tokens_grant_id_idx on oauth_tokens (grant_id);
create index oauth_tokens_family_id_idx on oauth_tokens (family_id);
create index oauth_tokens_expires_at_idx on oauth_tokens (expires_at);
revoke all on oauth_tokens from nexgile_app;

-- The desktop app (HND-03 confirms the paths; HND-05 adds its gateway resource). Loopback redirect URIs match on
-- any port: `/oauth/callback` is CraftOAuth's, `/callback` the desktop's `oauth:start` flow's.
insert into oauth_clients (id, kind, client_name, redirect_uris, allowed_resources) values (
  'nexgile-desktop-cloud',
  'first_party',
  'Nexgile Code desktop app',
  array['http://localhost/oauth/callback', 'http://127.0.0.1/oauth/callback', 'http://localhost/callback', 'http://127.0.0.1/callback'],
  array['/mcp', '/api']
);

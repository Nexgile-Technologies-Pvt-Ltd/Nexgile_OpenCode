-- PLT-14: personal and service API tokens (docs/cloud/api-tokens.md).
--
-- Only the SHA-256 of a token is stored (`token_hash`; 32 random bytes need no slow hash) and its first 8 characters
-- (`display_prefix`) for lists. A personal token belongs to one person in one organisation and acts with their current
-- role; a service token acts with `service_role`. Every token expires. The lookup by hash runs before the organisation
-- is known, through the system task `auth.api_token_lookup` (apps/platform-api/src/SYSTEM_DB_USES.md); everything else
-- runs in the organisation's `withOrg` (org_isolation), or in the person's `withUser` for their own tokens across
-- organisations (user_own, outside any organisation's scope). Ended rows are kept 30 days, then the daily
-- `api_tokens.cleanup` job deletes them.

create table api_tokens (
  id uuid primary key,
  org_id uuid not null references organizations(id),
  kind text not null check (kind in ('personal', 'service')),
  user_id uuid references users(id),
  name text not null check (length(name) between 1 and 80),
  token_hash bytea not null unique check (length(token_hash) = 32),
  display_prefix text not null check (display_prefix ~ '^ng[ps]_[A-Za-z0-9_-]{4}$'),
  scopes text[] not null check (cardinality(scopes) between 1 and 50),
  service_role text check (service_role in ('admin', 'editor', 'viewer')),
  created_by uuid not null references users(id),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  last_used_at timestamptz,
  last_used_ip inet,
  -- when the `api_token.expiring` notice went out (once per token, 7 days before `expires_at`)
  expiry_notified_at timestamptz,
  revoked_at timestamptz,
  revoked_by uuid,
  revoked_reason text check (revoked_reason in ('revoked', 'member_removed', 'org_deleted', 'user_disabled')),
  check ((kind = 'personal') = (user_id is not null)),
  check ((kind = 'service') = (service_role is not null)),
  check (expires_at > created_at),
  check ((revoked_at is null) = (revoked_reason is null))
);
create index api_tokens_org_id_active_idx on api_tokens (org_id) where revoked_at is null;
create index api_tokens_user_id_active_idx on api_tokens (user_id) where revoked_at is null;
-- the daily jobs: expiry notices and the deletion of ended rows
create index api_tokens_expires_at_idx on api_tokens (expires_at) where revoked_at is null;
create index api_tokens_revoked_at_idx on api_tokens (revoked_at) where revoked_at is not null;

alter table api_tokens enable row level security;
alter table api_tokens force row level security;
create policy org_isolation on api_tokens
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy user_own on api_tokens
  using (nullif(current_setting('app.org_id', true), '') is null and user_id = nullif(current_setting('app.user_id', true), '')::uuid)
  with check (nullif(current_setting('app.org_id', true), '') is null and user_id = nullif(current_setting('app.user_id', true), '')::uuid);

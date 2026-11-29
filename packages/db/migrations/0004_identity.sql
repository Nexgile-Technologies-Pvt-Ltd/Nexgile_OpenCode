-- PLT-03: people, their sign-in identities, sessions and sign-in attempts (apps/platform-api/src/modules/identity).
--
-- The four tables have no org_id: a person exists across organisations. GLOBAL_TABLES.md lists them.
-- Everything before the person is known (an attempt by its state hash, an identity by provider and subject, the user
-- and session created in the callback, a session by its token hash) runs through Db.system('identity.lookup');
-- everything after (/me, the session list and revocations, last_seen_at) runs through Db.withUser(userId), where
-- row-level security on app.user_id shows only that person's rows.
--
-- Session, CSRF and state tokens are 32 random bytes; only their SHA-256 is stored, so a copy of the database holds
-- no usable session.

create extension if not exists citext;

create table users (
  id uuid primary key,
  primary_email citext check (length(primary_email) <= 320),
  email_verified boolean not null default false,
  display_name text check (length(display_name) <= 200),
  created_at timestamptz not null default now(),
  last_sign_in_at timestamptz,
  disabled_at timestamptz,
  deleted_at timestamptz
);
-- One person per email address: a second identity with the same email is refused (no account linking by email).
create unique index users_primary_email_key on users (primary_email) where deleted_at is null;
alter table users enable row level security;
alter table users force row level security;
create policy user_isolation on users
  using (id = nullif(current_setting('app.user_id', true), '')::uuid)
  with check (id = nullif(current_setting('app.user_id', true), '')::uuid);

create table user_identities (
  id uuid primary key,
  user_id uuid not null references users(id),
  provider text not null check (length(provider) <= 64),
  subject text not null check (length(subject) <= 255),
  email citext check (length(email) <= 320),
  created_at timestamptz not null default now(),
  unique (provider, subject)
);
create index user_identities_user_id_idx on user_identities (user_id);
alter table user_identities enable row level security;
alter table user_identities force row level security;
create policy user_isolation on user_identities
  using (user_id = nullif(current_setting('app.user_id', true), '')::uuid)
  with check (user_id = nullif(current_setting('app.user_id', true), '')::uuid);

create table user_sessions (
  id uuid primary key,
  user_id uuid not null references users(id),
  token_hash bytea not null unique check (length(token_hash) = 32),
  csrf_token_hash bytea not null check (length(csrf_token_hash) = 32),
  created_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  idle_expires_at timestamptz not null,
  absolute_expires_at timestamptz not null,
  revoked_at timestamptz,
  revoked_reason text check (length(revoked_reason) <= 64),
  created_ip inet,
  user_agent text check (length(user_agent) <= 512),
  current_org_id uuid,
  -- When the person last proved who they are (the ID token's auth_time): requireRecentAuth compares with it.
  authenticated_at timestamptz not null default now()
);
create index user_sessions_user_id_idx on user_sessions (user_id) where revoked_at is null;
-- identity.cleanup deletes sessions revoked or expired more than 30 days ago.
create index user_sessions_revoked_at_idx on user_sessions (revoked_at) where revoked_at is not null;
create index user_sessions_absolute_expires_at_idx on user_sessions (absolute_expires_at);
alter table user_sessions enable row level security;
alter table user_sessions force row level security;
create policy user_isolation on user_sessions
  using (user_id = nullif(current_setting('app.user_id', true), '')::uuid)
  with check (user_id = nullif(current_setting('app.user_id', true), '')::uuid);

create table sign_in_attempts (
  id uuid primary key,
  state_hash bytea not null unique check (length(state_hash) = 32),
  browser_binding_hash bytea not null check (length(browser_binding_hash) = 32),
  nonce text not null check (length(nonce) <= 128),
  code_verifier text not null check (length(code_verifier) between 43 and 128),
  return_to text not null check (length(return_to) <= 2048),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  consumed_at timestamptz
);
create index sign_in_attempts_created_at_idx on sign_in_attempts (created_at);
-- No person and no row-level security: only Db.system('identity.lookup') (and the cleanup) reaches it.
revoke all on sign_in_attempts from nexgile_app;

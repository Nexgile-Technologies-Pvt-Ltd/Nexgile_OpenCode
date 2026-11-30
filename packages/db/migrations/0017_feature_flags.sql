-- OPS-16: feature flags, kill switches, the beta allow-list and the waitlist (apps/platform-api/src/flags,
-- apps/platform-api/src/beta).
--
-- All four tables are global (GLOBAL_TABLES.md): flags, their changes and the allow-list describe the platform, and a
-- waitlist entry belongs to no organisation and no account yet. The request role has no grant on any of them. Every
-- instance reads `feature_flags` every 10 s through `Db.system('flags')`; operators change it through
-- `bun run admin flags …`, which writes the `feature_flag_changes` row and the audit event in the same transaction.
-- The first sign-in reads `beta_allowlist` inside its `identity.lookup` transaction; `POST /api/v1/waitlist` and
-- `bun run admin beta …` write through `Db.system('beta')` (apps/platform-api/src/SYSTEM_DB_USES.md).
--
-- `feature_flag_changes` is kept for a year, like security logs (the daily `flags.changes_cleanup` job). Waitlist
-- entries are personal data: OPS-07 lists them, deletes them after 12 months and includes them in exports.

create table feature_flags (
  key text primary key check (key ~ '^(cloud|specs)(\.[a-z][a-z0-9_]*)+$' and length(key) <= 100),
  rules jsonb not null check (jsonb_typeof(rules) = 'object'),
  updated_at timestamptz not null,
  updated_by text not null check (length(updated_by) between 1 and 320)
);
revoke all on feature_flags from nexgile_app;

create table feature_flag_changes (
  id uuid primary key,
  key text not null check (key ~ '^(cloud|specs)(\.[a-z][a-z0-9_]*)+$' and length(key) <= 100),
  before jsonb,
  after jsonb not null,
  changed_by text not null check (length(changed_by) between 1 and 320),
  reason text not null check (length(btrim(reason)) between 1 and 1000),
  changed_at timestamptz not null
);
create index feature_flag_changes_key_changed_at_idx on feature_flag_changes (key, changed_at desc);
create index feature_flag_changes_changed_at_idx on feature_flag_changes (changed_at);
revoke all on feature_flag_changes from nexgile_app;

-- `value`: a lower-case email address (kind 'email'), a lower-case domain (kind 'domain'), or an organisation id
-- (kind 'org': the slug the operator typed is resolved once, so a rename keeps the entry).
create table beta_allowlist (
  id uuid primary key,
  kind text not null check (kind in ('email', 'domain', 'org')),
  value text not null check (length(value) between 1 and 320 and value = lower(value)),
  note text not null check (length(btrim(note)) between 1 and 1000),
  added_by text not null check (length(added_by) between 1 and 320),
  added_at timestamptz not null,
  unique (kind, value)
);
revoke all on beta_allowlist from nexgile_app;

create table waitlist (
  id uuid primary key,
  email citext not null unique check (length(email) <= 254),
  name text check (length(name) <= 200),
  company text check (length(company) <= 200),
  use_case text check (length(use_case) <= 2000),
  created_at timestamptz not null,
  invited_at timestamptz
);
-- OPS-07's retention deletes entries older than 12 months.
create index waitlist_created_at_idx on waitlist (created_at);
revoke all on waitlist from nexgile_app;

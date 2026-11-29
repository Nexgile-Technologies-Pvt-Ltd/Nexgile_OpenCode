-- PLT-05: the GitHub App (apps/platform-api/src/modules/git, docs/cloud/github-app.md).
--
-- An organisation attaches GitHub App installations (git_installations) through the install flow, which proves that
-- the person who installed the App can see the installation; the installation's repositories (repositories) are
-- synced from GitHub and kept up to date by webhooks. No token is ever stored: installation tokens live in memory.
--
-- git_installations, repositories and git_install_attempts follow the tenant convention (git_install_attempts also
-- allows the person who started an attempt, because the callback knows the person before the organisation).
-- webhook_deliveries is global (GLOBAL_TABLES.md): a delivery arrives before its organisation is known, so only
-- Db.system('webhook.route') reaches it and the request role has no grant on it. Finding the organisation of an
-- installation across organisations is the system task git.installation.attach (the attach check) and webhook.route
-- (routing a delivery), and listing every installation for the 6-hourly sync is git.sync
-- (apps/platform-api/src/SYSTEM_DB_USES.md).

-- One row per installation an organisation attached. `external_id` is GitHub's installation id. An installation
-- belongs to one organisation at a time: the unique index covers attached rows only, so a detached installation
-- (`removed_at` set) can be attached again, to the same organisation (the row comes back with its repositories) or
-- to another one (a new row). A unique violation is answered `already_attached` even when row-level security hides
-- the other organisation's row: PostgreSQL enforces a unique index across rows a policy hides.
create table git_installations (
  id uuid primary key,
  org_id uuid not null references organizations(id),
  provider text not null check (provider in ('github', 'gitlab', 'generic')),
  external_id text not null check (length(external_id) between 1 and 64),
  account_login text not null check (length(account_login) between 1 and 255),
  account_type text not null check (length(account_type) between 1 and 32),
  repository_selection text check (repository_selection in ('all', 'selected')),
  permissions jsonb not null default '{}',
  suspended_at timestamptz,
  installed_by uuid references users(id),
  -- The last sync a person asked for (POST …/repositories/sync): at most one per installation every 5 minutes, across
  -- every API instance, claimed by an update of this row.
  sync_requested_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  removed_at timestamptz
);
create unique index git_installations_attached_key on git_installations (provider, external_id) where removed_at is null;
create index git_installations_org_id_idx on git_installations (org_id);
alter table git_installations enable row level security;
alter table git_installations force row level security;
create policy org_isolation on git_installations
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);

-- The repositories an installation reaches, as GitHub last answered (sync job and webhooks). `external_id` is
-- GitHub's repository id; `clone_url` is stored as the API returns it. A repository the installation no longer
-- reaches (or that was deleted) keeps its row with `removed_at`, so workspaces that point at it (PLT-07) can say so.
create table repositories (
  id uuid primary key,
  org_id uuid not null references organizations(id),
  installation_id uuid not null references git_installations(id),
  provider text not null check (provider in ('github', 'gitlab', 'generic')),
  external_id text not null check (length(external_id) between 1 and 64),
  full_name text not null check (length(full_name) between 3 and 512),
  default_branch text check (length(default_branch) between 1 and 255),
  private boolean not null,
  archived boolean not null default false,
  html_url text not null check (length(html_url) between 1 and 2048),
  clone_url text not null check (length(clone_url) between 1 and 2048),
  pushed_at timestamptz,
  synced_at timestamptz not null,
  removed_at timestamptz,
  unique (provider, external_id, org_id)
);
-- The repository list: not removed, newest push first (never-pushed ones last), then by id; the expression is the
-- list's sort key, so its keyset pages read the index in order.
create index repositories_org_id_pushed_at_idx on repositories (org_id, (coalesce(pushed_at, '-infinity'::timestamptz)) desc, id desc) where removed_at is null;
create index repositories_installation_id_idx on repositories (installation_id);
alter table repositories enable row level security;
alter table repositories force row level security;
create policy org_isolation on repositories
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);

-- Every webhook delivery GitHub sent, keyed by its `X-GitHub-Delivery` id (a redelivery keeps the id). `payload` is
-- the parsed body while the `github.webhook` job may still need it, and null once the job ends done, ignored or
-- dead (job payloads hold only `{ provider, deliveryId }`: PLT-02 caps them at 64 KiB, and GitHub bodies reach
-- 25 MB). Rows are deleted 14 days after they arrived (`github.deliveries.cleanup`).
create table webhook_deliveries (
  provider text not null check (provider in ('github', 'gitlab')),
  delivery_id text not null check (length(delivery_id) between 1 and 100),
  event text not null check (length(event) between 1 and 100),
  action text check (length(action) <= 100),
  installation_external_id text check (length(installation_external_id) <= 64),
  received_at timestamptz not null default now(),
  status text not null default 'queued' check (status in ('queued', 'running', 'done', 'ignored', 'failed', 'dead')),
  attempts int not null default 0,
  last_error text check (length(last_error) <= 2000),
  payload jsonb,
  primary key (provider, delivery_id)
);
create index webhook_deliveries_received_at_idx on webhook_deliveries (received_at);
revoke all on webhook_deliveries from nexgile_app;

-- An install the person started (POST .../git/github/install): the SHA-256 of the state, single use, 15 minutes.
-- The callback reads it through Db.withUser (the person is known, the organisation is not yet), hence the second
-- policy on user_id.
create table git_install_attempts (
  state_hash bytea primary key check (length(state_hash) = 32),
  org_id uuid not null references organizations(id),
  user_id uuid not null references users(id),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  consumed_at timestamptz,
  check (expires_at > created_at)
);
create index git_install_attempts_org_id_idx on git_install_attempts (org_id);
create index git_install_attempts_user_id_idx on git_install_attempts (user_id, created_at desc) where consumed_at is null;
create index git_install_attempts_expires_at_idx on git_install_attempts (expires_at);
alter table git_install_attempts enable row level security;
alter table git_install_attempts force row level security;
create policy org_isolation on git_install_attempts
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy user_attempts on git_install_attempts
  using (user_id = nullif(current_setting('app.user_id', true), '')::uuid)
  with check (user_id = nullif(current_setting('app.user_id', true), '')::uuid);

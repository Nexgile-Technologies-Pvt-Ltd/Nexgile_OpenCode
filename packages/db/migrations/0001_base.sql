-- 0001_base: roles, default grants, and the base tables of the control plane.
-- Conventions (docs/cloud/database.md): every table with customer data has `org_id uuid not null`, an index that
-- starts with `org_id`, row-level security enabled and forced, and the `org_isolation` policy. A table without
-- `org_id` is listed with its reason in GLOBAL_TABLES.md. `bun packages/db/src/migrate.ts verify` checks all of it.

-- Roles belong to the whole server, and the test harness migrates many databases on one server, so each role is
-- created only when missing. In staging and production they are provisioned (with passwords) before the first
-- migration, and these blocks do nothing. No password is set here.
do $$ begin
  if not exists (select from pg_roles where rolname = 'nexgile_app') then create role nexgile_app nologin; end if;
end $$;
do $$ begin
  if not exists (select from pg_roles where rolname = 'nexgile_system') then create role nexgile_system nologin bypassrls; end if;
end $$;
do $$ begin
  if not exists (select from pg_roles where rolname = 'nexgile_migrator') then create role nexgile_migrator nologin bypassrls; end if;
end $$;

-- Every table this migrating user creates from here on (in this and later migrations) gets the same grants.
alter default privileges in schema public grant select, insert, update, delete on tables to nexgile_app, nexgile_system;

create table if not exists schema_migrations (
  id int primary key,
  name text not null,
  sha256 text not null,
  applied_at timestamptz not null default now(),
  duration_ms int not null
);
grant select on schema_migrations to nexgile_system;

create table organizations (
  id uuid primary key,
  slug text not null unique,
  name text not null,
  created_at timestamptz not null default now(),
  deleted_at timestamptz
);
alter table organizations enable row level security;
alter table organizations force row level security;
-- The organisation row is its own tenant: inside withOrg(X) only X's row is visible, and only X can be created.
create policy org_isolation on organizations
  using (id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (id = nullif(current_setting('app.org_id', true), '')::uuid);

create table audit_events (
  id uuid primary key,
  org_id uuid references organizations(id),   -- null for platform events
  occurred_at timestamptz not null default now(),
  actor_type text not null check (actor_type in ('user', 'api_token', 'runner', 'system', 'webhook', 'anonymous', 'operator')),
  actor_id text,
  action text not null,
  target_type text,
  target_id text,
  outcome text not null check (outcome in ('success', 'denied', 'failure')),
  request_id text,
  ip inet,
  user_agent text,
  details jsonb not null default '{}'
);
create index audit_events_org_id_occurred_at_idx on audit_events (org_id, occurred_at desc);
alter table audit_events enable row level security;
alter table audit_events force row level security;
-- A platform row (null org_id) can be inserted only outside withOrg, and no app query ever sees one.
create policy org_isolation on audit_events
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (
    org_id = nullif(current_setting('app.org_id', true), '')::uuid
    or (org_id is null and nullif(current_setting('app.org_id', true), '') is null)
  );
-- Insert-only for the app.
revoke update, delete on audit_events from nexgile_app;

create table jobs (
  id uuid primary key,
  org_id uuid references organizations(id),   -- null for platform jobs
  kind text not null,
  payload jsonb not null,
  status text not null default 'queued' check (status in ('queued', 'running', 'done', 'failed', 'dead')),
  run_at timestamptz not null default now(),
  attempts int not null default 0,
  max_attempts int not null default 8,
  locked_by text,
  locked_until timestamptz,
  last_error text,
  dedupe_key text unique,
  created_at timestamptz not null default now(),
  finished_at timestamptz
);
create index jobs_status_run_at_idx on jobs (status, run_at);
create index jobs_org_id_idx on jobs (org_id);
create index jobs_finished_at_idx on jobs (finished_at) where status in ('done', 'dead');
alter table jobs enable row level security;
alter table jobs force row level security;
create policy org_isolation on jobs
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (
    org_id = nullif(current_setting('app.org_id', true), '')::uuid
    or (org_id is null and nullif(current_setting('app.org_id', true), '') is null)
  );

-- Global: counters of the PostgreSQL rate-limit store, keyed by route, rule and subject (see GLOBAL_TABLES.md).
create unlogged table rate_limit_windows (
  key text not null,
  window_start timestamptz not null,
  hits int not null,
  primary key (key, window_start)
);
create index rate_limit_windows_window_start_idx on rate_limit_windows (window_start);

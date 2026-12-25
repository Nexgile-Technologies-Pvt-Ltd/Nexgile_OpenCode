-- STU-12 (#1413): the Runtimes in the customers' networks that are connected with Studio (apps/platform-api/src/studio/runtimes,
-- docs/agents/connect-studio.md). A Runtime only calls out; what the two say to each other is packages/agent-spec/src/studio-link.
--
-- studio_runtimes: code_hash, code_expires_at: the one-time code that pairs a Runtime with the row, as its SHA-256; it goes with its
-- use. public_key: the Runtime's key (Ed25519), which every request of it is checked with; null until one was paired, and again after
-- somebody took it back (taken_back_at). The private key never leaves the Runtime. version, link, last_seen_at, said: what the Runtime
-- told the last time it asked: the version of its messages, whether it is ready, the ids of its areas and packages, and what it takes.
-- No name and no text of its work is in it. clock_behind_ms: how far the clock of its server is behind ours.
--
-- studio_runtime_nonces: the requests of the last minutes, so that a recorded one cannot be sent again.
--
-- studio_runtime_orders: a draft that somebody wants to see run in a test area: `try` or `tests`. The order (what the person typed in)
-- and the answer are encrypted with the organisation's key. A Runtime takes an order, and names it in each request while it works on it:
-- after taken_until without a word it is given to the next request. The row goes 30 days after it was made.
--
-- studio_runtime_numbers: how many runs a package had in an area on a day, how they ended and what its models cost. The Runtime sends
-- the numbers of a day again and again, and the newest ones hold. Runs for tests are not in them.
--
-- Tenant convention: org_id, row-level security enabled and forced, the org_isolation, platform_roles and backup_read policies, keys
-- starting with org_id. `guest_limit` (0303, ADR 0028): a guest with a role on a project of Specs reads nothing of them. Everything
-- goes with the organisation, and with the Runtime's row. Expand only: four new tables.
create table studio_runtimes (
  id uuid not null,
  org_id uuid not null references organizations(id) on delete cascade,
  name text not null check (length(name) between 1 and 100),
  created_by uuid references users(id) on delete set null,
  created_at timestamptz not null default now(),
  code_hash bytea check (octet_length(code_hash) = 32),
  code_expires_at timestamptz,
  public_key text check (public_key ~ '^[A-Za-z0-9_-]{43}$'),
  paired_at timestamptz,
  taken_back_at timestamptz,
  version text check (length(version) between 5 and 60),
  link integer check (link >= 1),
  last_seen_at timestamptz,
  said jsonb not null default '{}' check (jsonb_typeof(said) = 'object' and octet_length(said::text) <= 4194304),
  clock_behind_ms bigint not null default 0,
  clock_wrong_at timestamptz,
  primary key (org_id, id),
  check ((code_hash is null) = (code_expires_at is null)),
  check ((public_key is null) = (paired_at is null))
);
-- A request names its Runtime, or a code, before its organisation is known.
create unique index studio_runtimes_id on studio_runtimes (id);
create unique index studio_runtimes_code on studio_runtimes (code_hash) where code_hash is not null;
alter table studio_runtimes enable row level security;
alter table studio_runtimes force row level security;
create policy org_isolation on studio_runtimes
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on studio_runtimes as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on studio_runtimes as permissive for select to nexgile_backup using (true);
create policy guest_limit on studio_runtimes as restrictive for select to nexgile_app using ((select public.guest_open()));

create table studio_runtime_nonces (
  org_id uuid not null,
  runtime_id uuid not null,
  nonce text not null check (nonce ~ '^[A-Za-z0-9_-]{16,64}$'),
  until timestamptz not null,
  primary key (org_id, runtime_id, nonce),
  foreign key (org_id, runtime_id) references studio_runtimes (org_id, id) on delete cascade
);
create index studio_runtime_nonces_until on studio_runtime_nonces (org_id, runtime_id, until);
alter table studio_runtime_nonces enable row level security;
alter table studio_runtime_nonces force row level security;
create policy org_isolation on studio_runtime_nonces
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on studio_runtime_nonces as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on studio_runtime_nonces as permissive for select to nexgile_backup using (true);
create policy guest_limit on studio_runtime_nonces as restrictive for select to nexgile_app using ((select public.guest_open()));

create table studio_runtime_orders (
  id uuid not null,
  org_id uuid not null,
  runtime_id uuid not null,
  kind text not null check (kind in ('try', 'tests')),
  link integer not null check (link >= 1),
  area text not null check (area ~ '^[a-z][a-z0-9-]{0,62}$'),
  project_id uuid not null,
  project_version integer not null check (project_version between 1 and 5000),
  order_encrypted bytea not null check (octet_length(order_encrypted) <= 8454144),
  state text not null default 'waiting' check (state in ('waiting', 'taken', 'done', 'failed', 'stopped')),
  tries smallint not null default 0 check (tries >= 0),
  taken_at timestamptz,
  taken_until timestamptz,
  failed text check (failed ~ '^[a-z][a-z_]{0,59}$'),
  answer_encrypted bytea check (octet_length(answer_encrypted) <= 17825792),
  created_by uuid references users(id) on delete set null,
  created_at timestamptz not null,
  expires_at timestamptz not null,                 -- nobody took it by then: it failed
  ended_at timestamptz,
  primary key (org_id, id),
  check ((state = 'taken') = (taken_until is not null)),
  check ((state in ('done', 'failed', 'stopped')) = (ended_at is not null)),
  check ((state = 'failed') = (failed is not null)),
  foreign key (org_id, runtime_id) references studio_runtimes (org_id, id) on delete cascade,
  foreign key (org_id, project_id) references studio_projects (org_id, id) on delete cascade
);
create index studio_runtime_orders_open on studio_runtime_orders (org_id, runtime_id, created_at) where state in ('waiting', 'taken');
create index studio_runtime_orders_project on studio_runtime_orders (org_id, project_id, created_at desc);
create index studio_runtime_orders_created on studio_runtime_orders (created_at);
alter table studio_runtime_orders enable row level security;
alter table studio_runtime_orders force row level security;
create policy org_isolation on studio_runtime_orders
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on studio_runtime_orders as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on studio_runtime_orders as permissive for select to nexgile_backup using (true);
create policy guest_limit on studio_runtime_orders as restrictive for select to nexgile_app using ((select public.guest_open()));

create table studio_runtime_numbers (
  org_id uuid not null,
  runtime_id uuid not null,
  day date not null,                               -- in the time zone of the area
  area text not null check (area ~ '^[a-z][a-z0-9-]{0,62}$'),
  package text not null check (package ~ '^[a-z0-9][a-z0-9-]{0,99}$'),
  started integer not null check (started >= 0),
  done integer not null check (done >= 0),
  failed integer not null check (failed >= 0),
  canceled integer not null check (canceled >= 0),
  overdue integer not null check (overdue >= 0),
  cost_usd numeric(18, 6) not null check (cost_usd >= 0),
  told_at timestamptz not null,
  primary key (org_id, runtime_id, day, area, package),
  foreign key (org_id, runtime_id) references studio_runtimes (org_id, id) on delete cascade
);
create index studio_runtime_numbers_day on studio_runtime_numbers (day);
alter table studio_runtime_numbers enable row level security;
alter table studio_runtime_numbers force row level security;
create policy org_isolation on studio_runtime_numbers
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on studio_runtime_numbers as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on studio_runtime_numbers as permissive for select to nexgile_backup using (true);
create policy guest_limit on studio_runtime_numbers as restrictive for select to nexgile_app using ((select public.guest_open()));

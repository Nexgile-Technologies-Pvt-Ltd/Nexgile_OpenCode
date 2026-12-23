-- SRC-10 (#913): relays, the programs that customers run inside their networks and that read Confluence, SharePoint Server
-- and file shares there for us (apps/relay, apps/platform-api/src/relay, docs/adr/0031-relay-inside-the-company-network.md).
--
-- relays: one for each connection of the kind `relay`. code_hash, code_expires_at: the one-time code that pairs a program with
-- it, as its SHA-256; it goes with its use. public_key: the program's key (Ed25519), which every request of it is checked
-- with; null until one was paired. The private key never leaves the program. version, sources, last_seen_at: what the program
-- said the last time it asked for work; sources are the names it gave the places it reads, and never an address. refused: the
-- last order that the program turned down by its own list of hosts. told_at: when it was said that nothing is heard of it.
--
-- relay_orders: what a sync, a reading of permissions or a check waits for: `list`, `read` or `readers`. The order and its
-- answer have names of documents and people in them, so both are encrypted with the organisation's key, and the row goes as
-- soon as the answer was fetched, or when nobody waits any more (expires_at). taken_until: how long the program that has it may
-- be silent before another request gets it again.
--
-- relay_nonces: the requests of the last minutes, so that a recorded one cannot be sent again.
--
-- Tenant convention: org_id, row-level security enabled and forced, the org_isolation, platform_roles and backup_read policies,
-- keys starting with org_id. All three go with the connection. Expand only: three new tables.
create table relays (
  id uuid not null,
  org_id uuid not null,
  connection_id uuid not null,
  code_hash bytea check (octet_length(code_hash) = 32),
  code_expires_at timestamptz,
  public_key text check (public_key ~ '^[A-Za-z0-9_-]{43}$'),
  paired_at timestamptz,
  version text check (version ~ '^[0-9]{1,5}\.[0-9]{1,5}\.[0-9]{1,5}$'),
  sources jsonb not null default '[]' check (jsonb_typeof(sources) = 'array' and octet_length(sources::text) <= 65536),
  last_seen_at timestamptz,
  refused jsonb check (jsonb_typeof(refused) = 'object' and octet_length(refused::text) <= 1024),
  told_at timestamptz,
  created_at timestamptz not null default now(),
  primary key (org_id, id),
  unique (org_id, connection_id),
  check ((code_hash is null) = (code_expires_at is null)),
  check ((public_key is null) = (paired_at is null)),
  foreign key (org_id, connection_id) references knowledge_connections (org_id, id) on delete cascade
);
-- A request names its relay, or a code, before its organisation is known.
create unique index relays_id on relays (id);
create unique index relays_code on relays (code_hash) where code_hash is not null;
alter table relays enable row level security;
alter table relays force row level security;
create policy org_isolation on relays
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on relays as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on relays as permissive for select to nexgile_backup using (true);

create table relay_orders (
  id uuid not null,
  org_id uuid not null,
  relay_id uuid not null,
  kind text not null check (kind ~ '^[a-z][a-z0-9_]{0,39}$'),
  order_encrypted bytea not null check (octet_length(order_encrypted) <= 1048576),
  state text not null default 'waiting' check (state in ('waiting', 'taken', 'answered')),
  tries smallint not null default 0 check (tries >= 0),
  taken_until timestamptz,
  answer_encrypted bytea check (octet_length(answer_encrypted) <= 33554432),
  object_id uuid,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  primary key (org_id, id),
  foreign key (org_id, relay_id) references relays (org_id, id) on delete cascade
);
create index relay_orders_relay on relay_orders (org_id, relay_id, created_at) where state <> 'answered';
create index relay_orders_expires on relay_orders (expires_at);
alter table relay_orders enable row level security;
alter table relay_orders force row level security;
create policy org_isolation on relay_orders
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on relay_orders as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on relay_orders as permissive for select to nexgile_backup using (true);

create table relay_nonces (
  org_id uuid not null,
  relay_id uuid not null,
  nonce text not null check (nonce ~ '^[A-Za-z0-9_-]{16,64}$'),
  until timestamptz not null,
  primary key (org_id, relay_id, nonce),
  foreign key (org_id, relay_id) references relays (org_id, id) on delete cascade
);
create index relay_nonces_until on relay_nonces (org_id, relay_id, until);
alter table relay_nonces enable row level security;
alter table relay_nonces force row level security;
create policy org_isolation on relay_nonces
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on relay_nonces as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on relay_nonces as permissive for select to nexgile_backup using (true);

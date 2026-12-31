-- MCH-12 (#2337): programs in a workspace reach systems inside the company's network, through the relay that runs there
-- (docs/cloud/inner-systems.md, docs/adr/0047-systems-in-the-company-network.md).
--
-- relays.systems_authority: the certificate (PEM) of the relay's own authority, which is good for the names of its systems alone. Its key
-- is at the relay and nowhere else.
--
-- relay_systems: what the relay's own file offers, as it told it last. gone_at: the file does not name it any more; what an administrator
-- chose for it stays, and holds again when the file names the same thing again. open_for: `nobody` until an administrator opens it, `all`
-- workspaces, or `some` (relay_system_openings). opened_as: a digest of what it was when it was opened: its kind, address, names and port.
-- When the relay's file changes one of them, the digest is another one, and the system is closed until somebody opened it again.
-- version: goes up with each change, so that nobody changes what they did not see.
--
-- relay_tunnels: the connections that are open now, one row each. The process that has the workspace's end keeps seen_at fresh; a row that
-- is not fresh any more is one of a process that ended. line_tries: how often the relay's end came to another process.
--
-- relay_tunnel_parts: what the two ends send each other when they are at two processes, encrypted with the organisation's key. Nothing of
-- it is worth keeping, so the table has no log (unlogged), as relay_parts (0347).
--
-- relay_system_uses: who used which system from where, how much and when, by the hour; never what was sent. id: made from what the row is
-- about, so that two processes count into the same one. The names are copies: the record stays when a relay or a workspace is removed.
--
-- Expand only: the release before this one knows none of these tables and leaves the new columns alone.
alter table relays
  add column systems_authority text check (octet_length(systems_authority) <= 262144),
  add column systems_told_at timestamptz;

create table relay_systems (
  id uuid not null,
  org_id uuid not null,
  relay_id uuid not null,
  ref text not null check (ref ~ '^[a-z0-9]([a-z0-9-]{0,38}[a-z0-9])?$'),
  place integer not null check (place >= 0),
  kind text not null check (kind in ('https', 'http', 'postgres', 'tcp')),
  name text not null check (char_length(name) between 1 and 200),
  address text not null check (char_length(address) between 1 and 500),
  hosts text[] not null check (cardinality(hosts) between 1 and 20),
  port integer not null check (port between 1 and 65535),
  reads_only boolean not null,
  is_limited boolean not null,
  signs_in boolean not null,
  problem text check (problem ~ '^[a-z][a-z0-9_]{0,59}$'),
  digest text not null check (char_length(digest) = 43),
  gone_at timestamptz,
  open_for text not null default 'nobody' check (open_for in ('nobody', 'all', 'some')),
  opened_as text check (char_length(opened_as) = 43),
  opened_by uuid references users (id) on delete set null,
  opened_at timestamptz,
  version integer not null default 1 check (version > 0),
  created_at timestamptz not null default now(),
  primary key (org_id, id),
  unique (org_id, relay_id, ref),
  check (open_for = 'nobody' or opened_as is not null),
  foreign key (org_id, relay_id) references relays (org_id, id) on delete cascade
);
create index relay_systems_open on relay_systems (org_id) where open_for <> 'nobody' and gone_at is null;
create index relay_systems_opened_by on relay_systems (opened_by) where opened_by is not null;

create table relay_system_openings (
  org_id uuid not null,
  system_id uuid not null,
  id uuid not null,
  workspace_id uuid references workspaces (id) on delete cascade,
  repository_id uuid,
  primary key (org_id, id),
  check (num_nonnulls(workspace_id, repository_id) = 1),
  unique (org_id, system_id, workspace_id),
  unique (org_id, system_id, repository_id),
  foreign key (org_id, system_id) references relay_systems (org_id, id) on delete cascade,
  foreign key (org_id, repository_id) references repositories (org_id, id) on delete cascade
);
create index relay_system_openings_workspace on relay_system_openings (org_id, workspace_id) where workspace_id is not null;
create index relay_system_openings_repository on relay_system_openings (org_id, repository_id) where repository_id is not null;

create table relay_tunnels (
  id uuid not null,
  org_id uuid not null,
  relay_id uuid not null,
  system_id uuid not null,
  workspace_id uuid not null references workspaces (id) on delete cascade,
  runner_instance_id uuid not null,
  person uuid,
  is_crossing boolean not null default false,
  line_tries smallint not null default 0 check (line_tries >= 0),
  opened_at timestamptz not null,
  seen_at timestamptz not null,
  primary key (org_id, id),
  foreign key (org_id, system_id) references relay_systems (org_id, id) on delete cascade,
  foreign key (org_id, runner_instance_id) references runner_instances (org_id, id) on delete cascade
);
create index relay_tunnels_workspace on relay_tunnels (org_id, workspace_id);
create index relay_tunnels_system on relay_tunnels (org_id, system_id);
create index relay_tunnels_instance on relay_tunnels (org_id, runner_instance_id);
create index relay_tunnels_seen on relay_tunnels (seen_at);

create unlogged table relay_tunnel_parts (
  org_id uuid not null,
  tunnel_id uuid not null,
  goes_to text not null check (goes_to in ('program', 'relay')),
  part integer not null check (part >= 0),
  body_encrypted bytea not null check (octet_length(body_encrypted) <= 6291456),
  created_at timestamptz not null default now(),
  primary key (org_id, tunnel_id, goes_to, part),
  foreign key (org_id, tunnel_id) references relay_tunnels (org_id, id) on delete cascade
);
alter table relay_tunnel_parts alter column body_encrypted set storage external;
alter table relay_tunnel_parts set (
  autovacuum_vacuum_scale_factor = 0, autovacuum_vacuum_threshold = 200, autovacuum_vacuum_cost_delay = 0,
  toast.autovacuum_vacuum_scale_factor = 0, toast.autovacuum_vacuum_threshold = 2000, toast.autovacuum_vacuum_cost_delay = 0
);

create table relay_system_uses (
  id uuid not null,
  org_id uuid not null references organizations (id) on delete cascade,
  system_id uuid not null,
  system_name text not null check (char_length(system_name) <= 200),
  relay_name text not null check (char_length(relay_name) <= 200),
  workspace_id uuid not null,
  workspace_name text not null check (char_length(workspace_name) <= 200),
  person uuid references users (id) on delete set null,
  hour timestamptz not null,
  connections bigint not null default 0 check (connections >= 0),
  requests bigint not null default 0 check (requests >= 0),
  refused bigint not null default 0 check (refused >= 0),
  bytes_up bigint not null default 0 check (bytes_up >= 0),
  bytes_down bigint not null default 0 check (bytes_down >= 0),
  first_at timestamptz not null,
  last_at timestamptz not null,
  primary key (org_id, id)
);
create index relay_system_uses_system on relay_system_uses (org_id, system_id, hour desc, id);
create index relay_system_uses_hour on relay_system_uses (hour);
create index relay_system_uses_person on relay_system_uses (person) where person is not null;

do $$
declare
  t text;
begin
  foreach t in array array['relay_systems', 'relay_system_openings', 'relay_tunnels', 'relay_tunnel_parts', 'relay_system_uses'] loop
    execute format('alter table %I enable row level security', t);
    execute format('alter table %I force row level security', t);
    execute format('create policy org_isolation on %I using (org_id = nullif(current_setting(''app.org_id'', true), '''')::uuid) with check (org_id = nullif(current_setting(''app.org_id'', true), '''')::uuid)', t);
    execute format('create policy platform_roles on %I as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true)', t);
    execute format('create policy backup_read on %I as permissive for select to nexgile_backup using (true)', t);
  end loop;
end $$;

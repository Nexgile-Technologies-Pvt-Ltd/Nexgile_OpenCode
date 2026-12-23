-- RPO-9 (#983): Git servers inside a customer's network, through the relay that runs there (docs/cloud/git-relay.md,
-- docs/adr/0032-git-through-the-relay.md).
--
-- relays.git_hosts: the Git servers that the relay named the last time it asked for work, with their addresses inside the network
-- and what is wrong with each. relay_orders.body_object_id: what a request sends along when it is long (a push), which lies in
-- object storage until the relay has fetched it.
--
-- relay_parts: the parts of a Git server's long answer that arrived at another process than the one whose workspace waits for
-- them. Each is encrypted with the organisation's key, lies here for milliseconds and is deleted when it is read; an order has at
-- most a few of them (`gitPartsAhead`). Nothing of it is worth keeping, so the table has no log (unlogged): after a crash it is
-- empty, and the clone that waited is asked for again. body_encrypted is null in the last row of an order, which says how the
-- answer ended.
--
-- git_token_credentials.relay_connection_id, relay_source: the connection's server is reached through this relay, under this
-- name of the relay's file. The credential is in that file, and none is stored here (token_encrypted holds the word `relay`).
-- relay_connection_id becomes null when the relay is removed; the connection then says so, and can be given to another one.
--
-- Expand only: the release before this one makes no such connection and leaves the new columns alone.
alter table relays add column git_hosts jsonb not null default '[]' check (jsonb_typeof(git_hosts) = 'array' and octet_length(git_hosts::text) <= 65536);
alter table relay_orders add column body_object_id uuid;

create unlogged table relay_parts (
  org_id uuid not null,
  order_id uuid not null,
  part integer not null check (part >= 0),
  body_encrypted bytea check (octet_length(body_encrypted) <= 4194304),
  failed text check (failed ~ '^[a-z][a-z0-9_]{0,59}$'),
  created_at timestamptz not null default now(),
  primary key (org_id, order_id, part),
  check (body_encrypted is null or failed is null),
  foreign key (org_id, order_id) references relay_orders (org_id, id) on delete cascade
);
-- Bytes that are encrypted already do not get smaller. Each part is written and deleted once, so what it leaves is taken away soon
-- and at full speed: a clone of some gigabytes would grow the table to that size otherwise.
alter table relay_parts alter column body_encrypted set storage external;
alter table relay_parts set (
  autovacuum_vacuum_scale_factor = 0, autovacuum_vacuum_threshold = 200, autovacuum_vacuum_cost_delay = 0,
  toast.autovacuum_vacuum_scale_factor = 0, toast.autovacuum_vacuum_threshold = 2000, toast.autovacuum_vacuum_cost_delay = 0
);
alter table relay_parts enable row level security;
alter table relay_parts force row level security;
create policy org_isolation on relay_parts
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on relay_parts as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on relay_parts as permissive for select to nexgile_backup using (true);

alter table git_token_credentials
  add column relay_connection_id uuid,
  add column relay_source text check (relay_source ~ '^[a-z0-9]([a-z0-9-]{0,38}[a-z0-9])?$');
alter table git_token_credentials
  add constraint git_token_credentials_relay_check check (relay_source is not null or relay_connection_id is null) not valid;
alter table git_token_credentials
  add constraint git_token_credentials_relay_fkey foreign key (org_id, relay_connection_id) references knowledge_connections (org_id, id) on delete set null (relay_connection_id) not valid;
alter table git_token_credentials validate constraint git_token_credentials_relay_check;
alter table git_token_credentials validate constraint git_token_credentials_relay_fkey;

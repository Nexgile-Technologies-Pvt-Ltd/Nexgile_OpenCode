-- PLT-08: the runner gateway's connections (apps/platform-api/src/modules/gateway/registry.ts).
--
-- One row per browser connection the gateway accepted. It is inserted with the upgrade: the connection limits count
-- the open rows in the same transaction, under advisory locks on the person, the workspace and the organisation, so
-- two instances sharing the database cannot both take the last place. The instance holding the connection updates
-- `last_seen_at` every 30 s and sets `closed_at` and `close_code` when it closes. A row whose instance stopped
-- updating it for 90 s counts as closed (the instance crashed). Ids and times only: no IP address, no content. The
-- daily `gateway.connections.cleanup` job deletes rows 30 days after they closed, and closes stale rows.
--
-- The tenant convention, plus `user_own` (select only, `user_id = app.user_id`): the per-person limit counts a
-- person's connections across organisations, and the 60 s re-check finds the open rows of a revoked session through
-- `withUser`. No foreign keys: a key share lock on the workspace or organisation row would wait for the reconciler
-- and the organisation routes that hold those rows `FOR UPDATE`; the rows hold ids only and age out.

create table gateway_connections (
  id text primary key check (length(id) between 1 and 64),
  org_id uuid not null,
  workspace_id uuid not null,
  user_id uuid not null,
  session_id uuid not null,
  instance_id text not null check (length(instance_id) between 1 and 128),
  opened_at timestamptz not null,
  last_seen_at timestamptz not null,
  closed_at timestamptz,
  close_code integer check (close_code between 1000 and 4999)
);
-- The per-workspace and per-organisation counts, and the instance's own rows.
create index gateway_connections_org_id_open_idx on gateway_connections (org_id, workspace_id) where closed_at is null;
create index gateway_connections_user_open_idx on gateway_connections (user_id) where closed_at is null;
create index gateway_connections_instance_open_idx on gateway_connections (instance_id) where closed_at is null;
create index gateway_connections_closed_at_idx on gateway_connections (closed_at) where closed_at is not null;
alter table gateway_connections enable row level security;
alter table gateway_connections force row level security;
create policy org_isolation on gateway_connections
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy user_own on gateway_connections for select
  using (user_id = nullif(current_setting('app.user_id', true), '')::uuid);

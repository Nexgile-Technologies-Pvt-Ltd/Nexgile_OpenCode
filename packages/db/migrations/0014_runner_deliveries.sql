-- PLT-15 M2: what the platform handed each runner instance once (apps/platform-api/src/modules/runners/deliveries.ts).
--
-- `GET /internal/v1/runner/secrets` writes the audit row `secret.delivered` (names only) once per runner instance and
-- secrets version: the first call with a version inserts its row here, a repeat finds it and writes no audit row. Rows
-- are deleted 30 days after the delivery by the daily `runner.control_cleanup` job, with expired runner credentials
-- and old runner events.
--
-- The tenant convention, as runner_credentials: the child names its runner instance by (org_id, id), so a row can only
-- ever point at an instance of its own organisation.

create table runner_deliveries (
  org_id uuid not null,
  runner_instance_id uuid not null,
  kind text not null check (kind in ('secrets')),
  version text not null check (length(version) between 1 and 64),
  delivered_at timestamptz not null,
  primary key (runner_instance_id, kind, version),
  foreign key (org_id, runner_instance_id) references runner_instances (org_id, id)
);
create index runner_deliveries_org_id_idx on runner_deliveries (org_id);
create index runner_deliveries_delivered_at_idx on runner_deliveries (delivered_at);
alter table runner_deliveries enable row level security;
alter table runner_deliveries force row level security;
create policy org_isolation on runner_deliveries
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);

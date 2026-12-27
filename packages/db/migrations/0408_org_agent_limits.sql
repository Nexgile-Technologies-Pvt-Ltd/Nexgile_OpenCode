-- What the agents of an organisation may spend and do at once, as its owners and admins set it
-- (apps/platform-api/src/agent-limits/, docs/cloud/organisation-ai.md#what-agents-may-spend). Until now these were the same numbers
-- for every organisation, and only somebody who runs the service could change them.
--
-- org_agent_limits: one row for an organisation that set something. A null column is the service's own number. The amounts are US
-- dollars: for a day (UTC) of the agents of Specs and Studio, of the long recovery runs and of the runs in the cloud, and for one
-- run. `answers_per_person`: what one person may ask the agents of Specs and Studio in a day. The upper bounds are the service's
-- (`AGENT_LIMITS_MAX_*`). `version` is for `expectedVersion`.
--
-- Tenant convention: org_id, row-level security enabled and forced, the org_isolation, platform_roles and backup_read policies. No
-- guest_limit policy: what a guest asks for counts against these limits too, in a transaction of their own.
-- Expand only: a new table.
create table org_agent_limits (
  org_id uuid primary key references organizations(id) on delete cascade,
  specs_day_usd numeric(10, 2) check (specs_day_usd > 0),
  recovery_day_usd numeric(10, 2) check (recovery_day_usd > 0),
  runs_day_usd numeric(10, 2) check (runs_day_usd > 0),
  run_usd numeric(10, 2) check (run_usd > 0),
  runs_at_once int check (runs_at_once > 0),
  jobs_at_once int check (jobs_at_once > 0),
  answers_per_person int check (answers_per_person > 0),
  version int not null default 1 check (version >= 1),
  updated_by uuid references users(id) on delete set null,
  updated_at timestamptz not null default now()
);
create index org_agent_limits_updated_by_idx on org_agent_limits (updated_by) where updated_by is not null;

alter table org_agent_limits enable row level security;
alter table org_agent_limits force row level security;
create policy org_isolation on org_agent_limits using (org_id = nullif(current_setting('app.org_id', true), '')::uuid) with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on org_agent_limits as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on org_agent_limits as permissive for select to nexgile_backup using (true);

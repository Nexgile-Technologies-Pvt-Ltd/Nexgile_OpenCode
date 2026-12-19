-- GRN-1.1 (#671): the progress of a guided workflow of the Specs agent in a project (GRN-1's Get started), so that a
-- later chat resumes it. One row per project and workflow; `state` is a small JSON object that the Ask the agent
-- chat reads and replaces with the Specs tools `get_workflow_state` and `set_workflow_state`
-- (apps/platform-api/src/specs/workflow-runs.ts; its shape is `@nexgile/platform-client`'s `WorkflowState`): the
-- step, the features chosen and how far each got, and a note for the next chat. Never a document's text; at most 16 KB
-- (checked by the tool, and here).
--
-- A run goes with its project (purged 30 days after a delete) and its organisation. `started_by` and `updated_by` are
-- set to null when the person is deleted.
--
-- Tenant convention: org_id, row-level security enabled and forced, the org_isolation, platform_roles and backup_read
-- policies, keys starting with org_id. Expand only: a new table nothing before this release reads.
create table spec_workflow_runs (
  org_id uuid not null,
  project_id uuid not null,
  workflow text not null check (workflow in ('get_started')),
  state jsonb not null check (jsonb_typeof(state) = 'object' and octet_length(state::text) <= 16384),
  started_by uuid references users (id) on delete set null,
  started_at timestamptz not null default now(),
  updated_by uuid references users (id) on delete set null,
  updated_at timestamptz not null default now(),
  primary key (org_id, project_id, workflow),
  foreign key (org_id, project_id) references spec_projects (org_id, id) on delete cascade
);
alter table spec_workflow_runs enable row level security;
alter table spec_workflow_runs force row level security;
create policy org_isolation on spec_workflow_runs
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on spec_workflow_runs as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on spec_workflow_runs as permissive for select to nexgile_backup using (true);

-- SAG-08: agent checks (apps/platform-api/src/specs/agent-jobs/kinds). Two kinds of SAG-01's agent jobs read a spec
-- and report: `analyze_requirements` (the deterministic findings at once, then the agent's, whose EARS rewrites become
-- SPC-04 suggestions) and `check_against_code` (which work items the code at the default branch implements, as status
-- proposals a person accepts). Nothing changes a work item until a person accepts its proposal.
--
-- agent_jobs gains:
-- - base_commit: the commit the check read (the runner's detached checkout), 40 or 64 hexadecimal digits.
-- - result: the report (`{ deterministic, agent, counts }` for an analysis, `{ verdict, counts }` for a check) at most
--   256 KB. It is customer content (model text about the documents and the code), cleared 90 days after the job
--   finished by `specs.agent_job.retention`, which keeps `counts` (OPS-07's data inventory).
--
-- work_item_status_proposals: one row per work item a check found done or partly done. `item_version` is SPC-10's
-- version of the item when the job started: accepting changes the item with that version, so an item changed since
-- answers 409 and the proposal becomes `stale`. `evidence` is the agent's words about the code, masked
-- (`redactSecretsInText`) and cut to 500 characters before it is stored. Tenant convention: org_id, row-level security
-- enabled and forced, the org_isolation and platform_roles policies, indexes starting with org_id. Rows go with their
-- job (deleted a year after it was created), item and organisation; the person who decided is set to null when the
-- person is deleted (OPS-07).

alter table agent_jobs add column base_commit text check (base_commit ~ '^[0-9a-f]{40}([0-9a-f]{24})?$');
alter table agent_jobs add column result jsonb check (result is null or (jsonb_typeof(result) = 'object' and octet_length(result::text) <= 262144));
-- The 90-day clearing of `result` (Db.system('retention.sweep'), across organisations).
create index agent_jobs_result_finished_idx on agent_jobs (finished_at) where result is not null;

create table work_item_status_proposals (
  id uuid primary key,
  org_id uuid not null references organizations(id) on delete cascade,
  job_id uuid not null,
  work_item_id uuid not null,
  item_version integer not null check (item_version >= 1),
  -- SPC-10's done status: a check proposes nothing else.
  proposed_status text not null check (proposed_status = 'done'),
  verdict text not null check (verdict in ('done', 'partial')),
  evidence text check (length(evidence) <= 500),
  base_commit text not null check (base_commit ~ '^[0-9a-f]{40}([0-9a-f]{24})?$'),
  state text not null default 'open' check (state in ('open', 'accepted', 'rejected', 'stale')),
  decided_by uuid references users(id) on delete set null,
  decided_at timestamptz,
  created_at timestamptz not null default now(),
  check ((state = 'open') = (decided_at is null)),
  -- A partly done item is shown, never accepted.
  check (verdict = 'done' or state <> 'accepted'),
  unique (org_id, id),
  unique (job_id, work_item_id),
  foreign key (org_id, job_id) references agent_jobs (org_id, id) on delete cascade,
  foreign key (org_id, work_item_id) references work_items (org_id, id) on delete cascade
);
-- A job's proposals (the proposals panel, accept-all).
create index work_item_status_proposals_org_id_job_id_idx on work_item_status_proposals (org_id, job_id);
-- An item's proposals (the item's own panel; the cascade of its deletion).
create index work_item_status_proposals_item_idx on work_item_status_proposals (org_id, work_item_id);
alter table work_item_status_proposals enable row level security;
alter table work_item_status_proposals force row level security;
create policy org_isolation on work_item_status_proposals
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on work_item_status_proposals as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);

-- SAG-01: specs agent jobs (apps/platform-api/src/specs/agent-jobs). One row per job that drafts or refines a spec
-- document (and the kinds SAG-05, SAG-06 and SAG-08 add) in the project's agent runner. The answer becomes SPC-04
-- suggestions; the row keeps only ids, counts, usage and error codes. The person's instruction and selected passage
-- are kept only while the job is not final (set to null in the transaction that gives it a final status).
--
-- Tenant convention: org_id, row-level security enabled and forced, the org_isolation policy, indexes starting with
-- org_id. Rows go with their project (SPC-01's purge, through the foreign key's cascade); a deleted spec or document
-- leaves the row with null ids, so the day's spend still counts it. The person who asked is set to null when the
-- person is deleted (OPS-07). Rows are deleted one year after they were created (`specs.agent_job.retention`).

create table agent_jobs (
  id uuid primary key,
  org_id uuid not null references organizations(id) on delete cascade,
  project_id uuid not null,
  -- Null for kinds without one (SAG-05), and after the spec or document was deleted.
  spec_id uuid,
  document_id uuid,
  -- 'draft' | 'refine' here; SAG-05, SAG-06 and SAG-08 register their own kinds.
  kind text not null check (kind ~ '^[a-z][a-z0-9_]{0,39}$'),
  -- The SpecAgentTarget of draft and refine; null for other kinds.
  target text check (target in ('requirements', 'bugfix', 'design', 'tasks', 'steering-product', 'steering-tech', 'steering-structure')),
  source text not null default 'person' check (source in ('person', 'automation')),
  requested_by uuid references users(id) on delete set null,
  -- SAG-04's automation; no foreign key (its table comes later).
  automation_id uuid,
  status text not null check (status in ('queued', 'dispatched', 'running', 'succeeded', 'failed', 'canceled', 'refused')),
  instruction text check (length(instruction) <= 4000),
  -- Ask agent: the selected passage as SPC-04 anchors a quote ({ exact, prefix?, suffix? }).
  selection jsonb check (selection is null or (jsonb_typeof(selection) = 'object' and pg_column_size(selection) <= 16384)),
  -- [{ documentId, revision }]: SPC-01's spec_documents.revision of each document the prompt used.
  base_versions jsonb not null check (jsonb_typeof(base_versions) = 'array' and pg_column_size(base_versions) <= 16384),
  -- The project's agent workspace the job ran in, and its runner session.
  workspace_id uuid,
  runner_session_id text check (length(runner_session_id) <= 200),
  model text check (length(model) <= 200),
  input_tokens integer check (input_tokens >= 0),
  output_tokens integer check (output_tokens >= 0),
  cost_usd numeric(10, 4) check (cost_usd >= 0),
  max_cost_usd numeric(10, 4) not null check (max_cost_usd > 0),
  suggestion_count integer not null default 0 check (suggestion_count >= 0),
  skipped_count integer not null default 0 check (skipped_count >= 0),
  error_code text check (error_code ~ '^[a-z][a-z0-9_]{0,39}$'),
  -- A short code (the runner's detail, a limit key), never text from the model or a document.
  error_detail text check (length(error_detail) <= 200),
  created_at timestamptz not null default now(),
  started_at timestamptz,
  finished_at timestamptz,
  check ((status in ('succeeded', 'failed', 'canceled', 'refused')) = (finished_at is not null)),
  check (status not in ('succeeded', 'failed', 'canceled', 'refused') or (instruction is null and selection is null)),
  unique (org_id, id),
  foreign key (org_id, project_id) references spec_projects (org_id, id) on delete cascade,
  foreign key (org_id, spec_id) references specs (org_id, id) on delete set null (spec_id),
  foreign key (org_id, document_id) references spec_documents (org_id, id) on delete set null (document_id)
);
-- Spend and usage reports.
create index agent_jobs_org_id_created_at_idx on agent_jobs (org_id, created_at);
-- The job list of a project (newest first).
create index agent_jobs_project_idx on agent_jobs (org_id, project_id, created_at desc, id desc);
-- One job at a time per document: a second request while one is not final answers 409 job_running.
create unique index agent_jobs_one_running on agent_jobs (org_id, document_id) where status in ('queued', 'dispatched', 'running');
-- The per-person rate (jobs a person started in the last hour).
create index agent_jobs_requester_idx on agent_jobs (org_id, requested_by, created_at) where source = 'person';
-- The day's spend: jobs that finished, and jobs not final yet (their cap is reserved).
create index agent_jobs_finished_idx on agent_jobs (org_id, finished_at) where finished_at is not null;
create index agent_jobs_active_idx on agent_jobs (org_id, status) where status in ('queued', 'dispatched', 'running');
-- The yearly retention sweep, across organisations (Db.system('retention.sweep')).
create index agent_jobs_created_at_idx on agent_jobs (created_at);
alter table agent_jobs enable row level security;
alter table agent_jobs force row level security;
create policy org_isolation on agent_jobs
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);

-- The project's agent workspace (PLT-07's kind 'specs_agent'), made on the project's first agent job. PLT-07's
-- `workspaces.spec_project_id` links it back; `createAgentWorkspace` returns the existing one, so this is a pointer
-- SAG-01 keeps, set to null when the workspace row goes.
alter table spec_projects add column agent_workspace_id uuid references workspaces(id) on delete set null;

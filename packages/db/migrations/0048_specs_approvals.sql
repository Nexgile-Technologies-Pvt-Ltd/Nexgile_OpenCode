-- SPC-07: approvals of a spec's phases (apps/platform-api/src/specs/approvals.ts). Who may approve is the spec's
-- approval policy; each approval is bound to an `approval` version of the document (the exact text it approved); a
-- phase is approved when its open approvals reach `required`, and its document is then locked
-- (`spec_documents.lock = 'approved'`). `specs.workflow` stays a SpecWorkflowState, changed only by `approvePhase` and
-- `reopenPhase` of @nexgile/spec-model.
--
-- Tenant convention: org_id, row-level security enabled and forced, the org_isolation policy, indexes starting with
-- org_id. Rows go with their spec and their project (SPC-01's purge, through the foreign keys' cascades). Approvals are
-- never deleted, only withdrawn. A person who deletes their account is set to null (OPS-07); the record stays.

-- Who may approve and how many approvals a phase needs (packages/platform-client `ApprovalPolicy`).
alter table specs add column approval_policy jsonb not null
  default '{"approverRoles": ["owner", "admin"], "approvers": [], "required": 1, "blockOnOpenComments": false, "blockOnPendingSuggestions": true}'::jsonb
  check (jsonb_typeof(approval_policy) = 'object' and pg_column_size(approval_policy) <= 8192);

create table spec_phase_approvals (
  id uuid primary key,
  org_id uuid not null,
  project_id uuid not null,
  spec_id uuid not null,
  phase text not null check (phase in ('requirements', 'bugfix', 'design', 'tasks')),
  -- The approver: the person, or the person an API token or MCP client acts for.
  user_id uuid references users(id) on delete set null,
  source text not null check (source in ('person', 'agent', 'automation', 'mcp', 'api')),
  -- The `approval` version of the document: its CRDT state and Markdown at the approved revision.
  version_id uuid not null references spec_document_versions (id) on delete cascade,
  revision bigint not null check (revision >= 1),
  note text check (length(note) <= 2000),
  created_at timestamptz not null default now(),
  withdrawn_at timestamptz,
  withdrawn_by uuid references users(id) on delete set null,
  -- `withdrawn`: by the approver; `reopened`: the phase or an earlier one was reopened; `approver_removed`: the
  -- approver may no longer approve (left the project, lost the role, taken out of the policy's approvers).
  withdraw_reason text check (withdraw_reason in ('withdrawn', 'reopened', 'approver_removed')),
  check ((withdrawn_at is null) = (withdraw_reason is null)),
  foreign key (org_id, spec_id) references specs (org_id, id) on delete cascade,
  foreign key (org_id, project_id) references spec_projects (org_id, id) on delete cascade
);
-- One open approval per person and phase: a retried or parallel second approval cannot be stored twice.
create unique index spec_phase_approvals_open_key on spec_phase_approvals (org_id, spec_id, phase, user_id) where withdrawn_at is null;
-- The bar and the Approvals panel: a spec's approvals, newest last.
create index spec_phase_approvals_spec_idx on spec_phase_approvals (org_id, spec_id, created_at);
-- Member and policy changes: the open approvals of a project.
create index spec_phase_approvals_project_idx on spec_phase_approvals (org_id, project_id) where withdrawn_at is null;
alter table spec_phase_approvals enable row level security;
alter table spec_phase_approvals force row level security;
create policy org_isolation on spec_phase_approvals
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);

-- Requests for review of a phase (the approvers chosen are notified through PLT-12).
create table spec_review_requests (
  id uuid primary key,
  org_id uuid not null,
  project_id uuid not null,
  spec_id uuid not null,
  phase text not null check (phase in ('requirements', 'bugfix', 'design', 'tasks')),
  requested_by uuid references users(id) on delete set null,
  requested_of uuid[] not null check (cardinality(requested_of) between 1 and 20),
  created_at timestamptz not null default now(),
  -- When the phase was approved or reopened.
  closed_at timestamptz,
  foreign key (org_id, spec_id) references specs (org_id, id) on delete cascade,
  foreign key (org_id, project_id) references spec_projects (org_id, id) on delete cascade
);
create index spec_review_requests_spec_idx on spec_review_requests (org_id, spec_id, phase, created_at);
create index spec_review_requests_project_idx on spec_review_requests (org_id, project_id);
alter table spec_review_requests enable row level security;
alter table spec_review_requests force row level security;
create policy org_isolation on spec_review_requests
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);

-- Reopens of a phase, with the reason the person gave (the Approvals panel's history).
create table spec_phase_reopens (
  id uuid primary key,
  org_id uuid not null,
  project_id uuid not null,
  spec_id uuid not null,
  phase text not null check (phase in ('requirements', 'bugfix', 'design', 'tasks')),
  reopened_by uuid references users(id) on delete set null,
  source text not null check (source in ('person', 'agent', 'automation', 'mcp', 'api')),
  -- `person`: the Reopen action; `suggestion`: accepting a suggestion on the approved document (SPC-04).
  cause text not null check (cause in ('person', 'suggestion')),
  reason text check (length(reason) <= 500),
  -- The phases whose approval this reopen withdrew (the phase and every later one that was approved).
  phases text[] not null check (cardinality(phases) <= 4),
  created_at timestamptz not null default now(),
  foreign key (org_id, spec_id) references specs (org_id, id) on delete cascade,
  foreign key (org_id, project_id) references spec_projects (org_id, id) on delete cascade
);
create index spec_phase_reopens_spec_idx on spec_phase_reopens (org_id, spec_id, created_at);
create index spec_phase_reopens_project_idx on spec_phase_reopens (org_id, project_id);
alter table spec_phase_reopens enable row level security;
alter table spec_phase_reopens force row level security;
create policy org_isolation on spec_phase_reopens
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);

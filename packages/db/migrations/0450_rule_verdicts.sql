-- OLD-3 (#1948): each rule is read beside its code by an agent, and written again when it does not say what the code does
-- (apps/platform-api/src/specs/rule-verdicts, docs/specs/rule-verdicts.md).
--
-- recovery_runs.kind: `write` writes the documents of the code, and checks their rules; `check` checks rules that are there.
-- recovery_documents.rules_from: the proposal (its answer and number) whose rules are in rule_verdicts, so that a document that is
-- proposed again is read again.
--
-- rule_verdicts: a rule that a run checks. It is of a document that an area proposed (recovery_document_id) or of one of the
-- project (document_id, rule_id). anchor: its id in its document. rule_text: as it stands now, before_key and wording_key: SHA-256 of
-- its first words and of those of now, without spaces and case. code: the lines it rests on, and code_key: SHA-256 of what they
-- say; so a rule with the same words and the same lines is not checked twice. state: `check` and `rewrite` wait for an agent, `person`
-- for a person; reason: why, also of one that is `skipped`. rounds, tries, asked_more, needs: how far it is
-- (packages/spec-model/src/rule-verdicts.ts). versions: each text with what a reader said of it. verdict, checked_at and commit_sha: what
-- the last reader said, when, and at which commit. to_place: words that wait to be written into the document of the project, or an
-- open point that waits to be raised; placing_at: when somebody took that on. place_error: why it failed. suggestion_id and point_id: what came of it.
--
-- rule_verdict_jobs: the agent jobs of a run that check rules or write them again: which rules, and what it cost.
--
-- Tenant convention: org_id, row-level security enabled and forced, the org_isolation, platform_roles, backup_read and
-- area_limit policies, indexes starting with org_id. Everything goes with the run, the document and the project. Expand only.
alter table recovery_runs add column kind text not null default 'write' check (kind in ('write', 'check'));
alter table recovery_documents add column rules_from text check (char_length(rules_from) between 1 and 80);

create table rule_verdicts (
  id uuid primary key,
  org_id uuid not null,
  project_id uuid not null,
  run_id uuid not null,
  recovery_document_id uuid references recovery_documents (id) on delete cascade,
  document_id uuid,
  rule_id uuid,
  position integer not null check (position >= 0),
  anchor text check (char_length(anchor) between 1 and 200),
  under text not null check (char_length(under) between 1 and 500),
  rule_text text not null check (char_length(rule_text) between 1 and 4000),
  before_key text not null check (before_key ~ '^[0-9a-f]{64}$'),
  wording_key text not null check (wording_key ~ '^[0-9a-f]{64}$'),
  code jsonb not null default '[]'::jsonb check (jsonb_typeof(code) = 'array' and octet_length(code::text) <= 262144),
  code_key text not null check (code_key ~ '^[0-9a-f]{64}$'),
  state text not null default 'check' check (state in ('check', 'rewrite', 'agrees', 'person', 'decided', 'skipped')),
  reason text check (char_length(reason) between 1 and 60),
  rounds integer not null default 0 check (rounds >= 0),
  tries integer not null default 0 check (tries >= 0),
  asked_more boolean not null default false,
  needs text check (char_length(needs) between 1 and 400),
  versions jsonb not null default '[]'::jsonb check (jsonb_typeof(versions) = 'array' and octet_length(versions::text) <= 524288),
  verdict text check (verdict in ('agrees', 'wrong', 'not_whole', 'cannot_tell')),
  commit_sha text check (commit_sha ~ '^(?:[0-9a-f]{40}|[0-9a-f]{64})$'),
  checked_at timestamptz,
  to_place text check (to_place in ('suggestion', 'point')),
  placing_at timestamptz,
  place_error text check (char_length(place_error) between 1 and 60),
  suggestion_id uuid,
  point_id uuid,
  decided_by uuid references users (id) on delete set null,
  decided_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check ((recovery_document_id is null) <> (document_id is null)),
  check ((reason is not null) = (state in ('person', 'decided', 'skipped'))),
  check ((decided_at is not null) = (state = 'decided')),
  unique (org_id, id),
  foreign key (org_id, project_id) references spec_projects (org_id, id) on delete cascade,
  foreign key (org_id, run_id) references recovery_runs (org_id, id) on delete cascade,
  foreign key (org_id, document_id) references spec_documents (org_id, id) on delete cascade,
  foreign key (org_id, rule_id) references feature_rules (org_id, id) on delete set null (rule_id),
  foreign key (org_id, suggestion_id) references spec_suggestions (org_id, id) on delete set null (suggestion_id),
  foreign key (org_id, point_id) references open_points (org_id, id) on delete set null (point_id)
);
create index rule_verdicts_run_idx on rule_verdicts (org_id, run_id, state, id);
create index rule_verdicts_project_idx on rule_verdicts (org_id, project_id, wording_key);
create index rule_verdicts_before_idx on rule_verdicts (org_id, project_id, before_key);
create index rule_verdicts_recovery_document_idx on rule_verdicts (recovery_document_id) where recovery_document_id is not null;
create index rule_verdicts_document_idx on rule_verdicts (org_id, document_id) where document_id is not null;
create index rule_verdicts_rule_idx on rule_verdicts (org_id, rule_id) where rule_id is not null;
create index rule_verdicts_suggestion_idx on rule_verdicts (org_id, suggestion_id) where suggestion_id is not null;
create index rule_verdicts_point_idx on rule_verdicts (org_id, point_id) where point_id is not null;
create index rule_verdicts_decided_by_idx on rule_verdicts (decided_by) where decided_by is not null;
alter table rule_verdicts enable row level security;
alter table rule_verdicts force row level security;
create policy org_isolation on rule_verdicts
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on rule_verdicts as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on rule_verdicts as permissive for select to nexgile_backup using (true);
create policy area_limit on rule_verdicts as restrictive for select to nexgile_app using ((select public.area_open())
  or project_id <> all ((select array(select public.area_projects()))::uuid[]));

create table rule_verdict_jobs (
  id uuid primary key,
  org_id uuid not null,
  project_id uuid not null,
  run_id uuid not null,
  agent_job_id uuid references agent_jobs (id) on delete set null,
  kind text not null check (kind in ('check', 'rewrite')),
  verdict_ids uuid[] not null check (cardinality(verdict_ids) between 1 and 100),
  max_cost_usd numeric(12, 6) not null check (max_cost_usd > 0),
  cost_usd numeric(14, 6) check (cost_usd >= 0),
  answered integer not null default 0 check (answered >= 0),
  error text check (char_length(error) between 1 and 80),
  created_at timestamptz not null default now(),
  ended_at timestamptz,
  check ((ended_at is null) = (cost_usd is null)),
  unique (org_id, id),
  foreign key (org_id, project_id) references spec_projects (org_id, id) on delete cascade,
  foreign key (org_id, run_id) references recovery_runs (org_id, id) on delete cascade
);
create index rule_verdict_jobs_run_idx on rule_verdict_jobs (org_id, run_id, created_at, id);
create unique index rule_verdict_jobs_agent_job_key on rule_verdict_jobs (agent_job_id) where agent_job_id is not null;
create index rule_verdict_jobs_project_idx on rule_verdict_jobs (org_id, project_id);
-- What the long runs of the organisation cost in a day (recovery/work-store.ts).
create index rule_verdict_jobs_day_idx on rule_verdict_jobs (org_id, ended_at);
alter table rule_verdict_jobs enable row level security;
alter table rule_verdict_jobs force row level security;
create policy org_isolation on rule_verdict_jobs
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on rule_verdict_jobs as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on rule_verdict_jobs as permissive for select to nexgile_backup using (true);
create policy area_limit on rule_verdict_jobs as restrictive for select to nexgile_app using ((select public.area_open())
  or project_id <> all ((select array(select public.area_projects()))::uuid[]));

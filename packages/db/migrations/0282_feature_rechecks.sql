-- RUL-7 (#1003): the features whose code changed since their rules were read (apps/platform-api/src/specs/feature-rechecks,
-- docs/specs/feature-rechecks.md).
--
-- feature_code_commits: for each feature document and repository the commit its rules are known to be right at: of the
-- first evidence that was found in the code, and from then on the commit of the last look that found the code the same,
-- or of the last time the agent read what changed. It never moves by itself with a push.
--
-- feature_rechecks: one look at what changed: `looking` (the worker compares the two commits of each repository), `ready`
-- (some features wait for a person to have them read), `reading` (the agent reads them), `stopped`, `done`, `failed`.
-- error: why it failed or stopped, a code. Two looks of a project are never at work together (the unique index).
-- files, full_features: what a run over everything would read, for the estimate beside this one's.
--
-- feature_recheck_items: each feature with what the look says of its code (verdict; reason: why nothing can be said),
-- the commits it compared, how many files moved, changed and are gone, how many pieces of evidence were found again, and
-- pairs: the names of the files the agent reads. state, agent_job_id, error, findings (what the agent says of each rule
-- that is not right any more, with its suggestion), rights (how many rules it says are still right, and their evidence
-- whose lines are others now) and unsaid (rules it could not judge) belong to the reading. settled: the next look compares from this one's commits.
--
-- rule_checks gets the agent's proposal for a rule that a person confirmed: its suggestion, the new words (null: the rule
-- is gone) and why. The rule waits in that person's queue while the suggestion is undecided.
--
-- Tenant convention: org_id, row-level security enabled and forced, the org_isolation, platform_roles and backup_read
-- policies, indexes starting with org_id. Everything goes with the project. Expand only.
create table feature_code_commits (
  org_id uuid not null,
  project_id uuid not null,
  document_id uuid not null,
  repository_id uuid not null,
  commit_sha text not null check (commit_sha ~ '^[0-9a-f]{40}([0-9a-f]{24})?$'),
  found_at timestamptz not null,
  primary key (org_id, document_id, repository_id),
  foreign key (org_id, project_id) references spec_projects (org_id, id) on delete cascade,
  foreign key (org_id, document_id) references spec_documents (org_id, id) on delete cascade,
  foreign key (org_id, repository_id) references spec_project_repositories (org_id, id) on delete cascade
);
create index feature_code_commits_project_idx on feature_code_commits (org_id, project_id);
create index feature_code_commits_repository_idx on feature_code_commits (org_id, repository_id);
alter table feature_code_commits enable row level security;
alter table feature_code_commits force row level security;
create policy org_isolation on feature_code_commits
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on feature_code_commits as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on feature_code_commits as permissive for select to nexgile_backup using (true);

create table feature_rechecks (
  id uuid primary key,
  org_id uuid not null,
  project_id uuid not null,
  state text not null default 'looking' check (state in ('looking', 'ready', 'reading', 'stopped', 'done', 'failed')),
  error text check (char_length(error) between 1 and 80),
  files integer not null default 0 check (files >= 0),
  full_features integer not null default 0 check (full_features >= 0),
  created_by uuid references users (id) on delete set null,
  started_by uuid references users (id) on delete set null,
  created_at timestamptz not null default now(),
  looked_at timestamptz,
  started_at timestamptz,
  ended_at timestamptz,
  updated_at timestamptz not null default now(),
  check ((ended_at is not null) = (state in ('done', 'failed'))),
  unique (org_id, id),
  foreign key (org_id, project_id) references spec_projects (org_id, id) on delete cascade
);
create index feature_rechecks_project_idx on feature_rechecks (org_id, project_id, created_at desc, id desc);
create unique index feature_rechecks_active_key on feature_rechecks (org_id, project_id) where state in ('looking', 'reading');
create index feature_rechecks_created_by_idx on feature_rechecks (created_by) where created_by is not null;
create index feature_rechecks_started_by_idx on feature_rechecks (started_by) where started_by is not null;
alter table feature_rechecks enable row level security;
alter table feature_rechecks force row level security;
create policy org_isolation on feature_rechecks
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on feature_rechecks as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on feature_rechecks as permissive for select to nexgile_backup using (true);

create table feature_recheck_items (
  id uuid primary key,
  org_id uuid not null,
  project_id uuid not null,
  recheck_id uuid not null,
  document_id uuid not null,
  position integer not null check (position >= 1),
  verdict text not null check (verdict in ('unchanged', 'moved', 'changed', 'gone', 'unknown')),
  reason text check (char_length(reason) between 1 and 60),
  commits jsonb not null default '[]'::jsonb check (jsonb_typeof(commits) = 'array' and octet_length(commits::text) <= 262144),
  files_moved integer not null default 0 check (files_moved >= 0),
  files_changed integer not null default 0 check (files_changed >= 0),
  files_gone integer not null default 0 check (files_gone >= 0),
  evidence_found integer not null default 0 check (evidence_found >= 0),
  evidence_lost integer not null default 0 check (evidence_lost >= 0),
  pairs jsonb not null default '[]'::jsonb check (jsonb_typeof(pairs) = 'array' and octet_length(pairs::text) <= 4194304),
  state text check (state in ('waiting', 'reading', 'done', 'failed')),
  agent_job_id uuid references agent_jobs (id) on delete set null,
  error text check (char_length(error) between 1 and 80),
  findings jsonb not null default '[]'::jsonb check (jsonb_typeof(findings) = 'array' and octet_length(findings::text) <= 1048576),
  rights jsonb not null default '{"rules": 0, "sources": []}'::jsonb check (jsonb_typeof(rights) = 'object' and octet_length(rights::text) <= 262144),
  unsaid jsonb not null default '{"rules": 0, "named": []}'::jsonb check (jsonb_typeof(unsaid) = 'object' and octet_length(unsaid::text) <= 131072),
  settled boolean not null default false,
  cost_usd numeric(12, 6) not null default 0 check (cost_usd >= 0),
  read_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check ((state is not null) = (verdict = 'changed')),
  check (verdict <> 'unknown' or reason is not null),
  check (reason is null or verdict in ('unknown', 'changed')),
  unique (org_id, id),
  unique (org_id, recheck_id, document_id),
  foreign key (org_id, project_id) references spec_projects (org_id, id) on delete cascade,
  foreign key (org_id, recheck_id) references feature_rechecks (org_id, id) on delete cascade,
  foreign key (org_id, document_id) references spec_documents (org_id, id) on delete cascade
);
create index feature_recheck_items_project_idx on feature_recheck_items (org_id, project_id);
create index feature_recheck_items_document_idx on feature_recheck_items (org_id, document_id);
create index feature_recheck_items_agent_job_idx on feature_recheck_items (agent_job_id) where agent_job_id is not null;
alter table feature_recheck_items enable row level security;
alter table feature_recheck_items force row level security;
create policy org_isolation on feature_recheck_items
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on feature_recheck_items as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on feature_recheck_items as permissive for select to nexgile_backup using (true);

alter table rule_checks
  add column proposal_id uuid,
  add column proposal_text text,
  add column proposal_why text;
alter table rule_checks add constraint rule_checks_proposal_check check (char_length(proposal_text) between 1 and 4000 and char_length(proposal_why) <= 1000) not valid;
alter table rule_checks validate constraint rule_checks_proposal_check;
alter table rule_checks add constraint rule_checks_proposal_fkey
  foreign key (org_id, proposal_id) references spec_suggestions (org_id, id) on delete set null (proposal_id) not valid;
alter table rule_checks validate constraint rule_checks_proposal_fkey;

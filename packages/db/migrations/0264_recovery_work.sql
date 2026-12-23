-- RPO-7.2 (#980): the work on the areas of a long recovery run (apps/platform-api/src/specs/recovery/work.ts,
-- docs/specs/recovery-runs.md).
--
-- recovery_runs.failures: tries that failed one after another; five of them pause the run.
-- recovery_areas.questions: the questions its answers asked.
--
-- recovery_jobs: every answer of the project's agent that worked on an area (kind area) or looked for features to put
-- together (kind merge). chat_id and message_id name the answer (Ask the agent: spec_agent_chats); the row stays when the chat goes,
-- since it holds what the answer cost. goes_on: it ran out of time with something written, and the same try of its area
-- goes on in the next answer. began: the agent took it, so it may have cost something. max_cost_usd: its limit, which is what it
-- counts for while it runs, and once it ended without anybody knowing its cost. lease_until: whoever works on it moves
-- this on; once it is over, the worker is gone and the area is tried again. merges: what a merge job proposed.
--
-- recovery_documents: the common list of a run: the features and designs that its areas proposed, each name and each title once.
-- title_key: the title as two are compared (service: NFKC, lower case, single spaces).
--
-- Tenant convention: org_id, row-level security enabled and forced, the org_isolation, platform_roles and backup_read
-- policies, indexes starting with org_id. Everything goes with the run. Expand only.
alter table recovery_runs add column failures integer not null default 0 check (failures >= 0);
alter table recovery_areas add column questions integer not null default 0 check (questions >= 0);

create table recovery_jobs (
  id uuid primary key,
  org_id uuid not null,
  project_id uuid not null,
  run_id uuid not null,
  kind text not null check (kind in ('area', 'merge')),
  area_id uuid,
  chat_id uuid,
  message_id uuid not null,
  state text not null default 'running' check (state in ('running', 'done', 'failed', 'canceled')),
  error text check (char_length(error) between 1 and 60),
  goes_on boolean not null default false,
  began boolean not null default false,
  max_cost_usd numeric(12, 6) not null check (max_cost_usd > 0),
  cost_usd numeric(12, 6) check (cost_usd >= 0),
  lease_until timestamptz not null,
  commit_sha text check (commit_sha ~ '^[0-9a-f]{40}([0-9a-f]{24})?$'),
  merges jsonb check (jsonb_typeof(merges) = 'array' and octet_length(merges::text) <= 262144),
  started_at timestamptz not null default now(),
  finished_at timestamptz,
  check ((finished_at is null) = (state = 'running')),
  unique (org_id, id),
  unique (org_id, message_id),
  foreign key (org_id, project_id) references spec_projects (org_id, id) on delete cascade,
  foreign key (org_id, run_id) references recovery_runs (org_id, id) on delete cascade,
  foreign key (org_id, area_id) references recovery_areas (org_id, id) on delete set null (area_id),
  foreign key (org_id, chat_id) references spec_agent_chats (org_id, id) on delete set null (chat_id)
);
create index recovery_jobs_run_idx on recovery_jobs (org_id, run_id, started_at);
create index recovery_jobs_project_idx on recovery_jobs (org_id, project_id);
create index recovery_jobs_area_idx on recovery_jobs (org_id, area_id) where area_id is not null;
create index recovery_jobs_chat_idx on recovery_jobs (org_id, chat_id) where chat_id is not null;
-- what the long runs of an organisation cost in a day
create index recovery_jobs_finished_idx on recovery_jobs (org_id, finished_at);
alter table recovery_jobs enable row level security;
alter table recovery_jobs force row level security;
create policy org_isolation on recovery_jobs
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on recovery_jobs as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on recovery_jobs as permissive for select to nexgile_backup using (true);

create table recovery_documents (
  id uuid primary key,
  org_id uuid not null,
  run_id uuid not null,
  area_id uuid not null,
  kind text not null check (kind in ('feature', 'system_design')),
  name text not null check (char_length(name) between 1 and 200),
  title text not null check (char_length(title) between 1 and 300),
  title_key text not null check (char_length(title_key) between 1 and 600),
  parent text check (char_length(parent) between 1 and 200),
  message_id uuid not null,
  proposal_id text not null check (char_length(proposal_id) between 1 and 20),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (org_id, run_id, name),
  unique (org_id, run_id, kind, title_key),
  foreign key (org_id, run_id) references recovery_runs (org_id, id) on delete cascade,
  foreign key (org_id, area_id) references recovery_areas (org_id, id) on delete cascade
);
create index recovery_documents_area_idx on recovery_documents (org_id, area_id);
alter table recovery_documents enable row level security;
alter table recovery_documents force row level security;
create policy org_isolation on recovery_documents
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on recovery_documents as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on recovery_documents as permissive for select to nexgile_backup using (true);

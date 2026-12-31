-- DPH-5 (#2240): a second agent looks whether a page is complete, and has the gaps filled (apps/platform-api/src/specs/depth, docs/specs/checks.md).
--
-- depth_checks: one check. message_id: of the pages that an answer wrote, those on its cards and those it suggested changes in; else of one
-- document. began: what started it. pages: `[{key, documentId, title, look}]`. key: the number of a card (`p1`), or the id of the document. look:
-- the titles of the requirements that are looked at; null: all. state: `waiting` for its agent job, `working`, `done`, `stopped` by a person,
-- `failed`; reason: why it ended early. counts: how it stands, as people see it (`DepthCounts` of packages/spec-model/src/depth-course.ts, and what it
-- wrote). sources: `[{name, kind, fileId}]`, what the agents read. notes: what one reading of the sources found, `{list}`, where they differ and
-- what they leave open, with their words; it holds for the sources with sources_sha, so that nobody reads the same ones twice.
--
-- run_id: the long run whose answer it looks at; is_counted: what it cost stands in the budget of the run.
--
-- depth_check_requirements: how far the check is with one requirement. document_id: the page as a document, also once a person took the card
-- over. text_sha: all its words when they were looked at last. course: what was said of each case and each finding
-- (packages/spec-model/src/depth-course.ts). placed_at: its questions stand as comments in the document. recorded_at: its cases stand in
-- requirement_case_states.
--
-- spec_agent_chat_messages.depth_check: how the check of an answer stands, as the answer shows it.
--
-- Tenant convention: org_id, row-level security enabled and forced, the org_isolation, platform_roles, backup_read and
-- area_limit policies, indexes starting with org_id. Everything goes with the answer or the document, and with the project. Expand only.
create table depth_checks (
  id uuid primary key,
  org_id uuid not null,
  project_id uuid not null,
  message_id uuid,
  document_id uuid,
  began text not null check (began in ('answer', 'job', 'run', 'person')),
  requested_by uuid references users (id) on delete set null,
  state text not null default 'waiting' check (state in ('waiting', 'working', 'done', 'stopped', 'failed')),
  reason text check (char_length(reason) between 1 and 60),
  pages jsonb not null default '[]'::jsonb check (jsonb_typeof(pages) = 'array' and octet_length(pages::text) <= 262144),
  agent_job_id uuid references agent_jobs (id) on delete set null,
  run_id uuid references recovery_runs (id) on delete set null,
  is_counted boolean not null default false,
  max_cost_usd numeric(12, 6) not null check (max_cost_usd > 0),
  cost_usd numeric(14, 6) not null default 0 check (cost_usd >= 0),
  counts jsonb not null default '{}'::jsonb check (jsonb_typeof(counts) = 'object'),
  sources_sha text check (sources_sha ~ '^[0-9a-f]{64}$'),
  sources jsonb not null default '[]'::jsonb check (jsonb_typeof(sources) = 'array' and octet_length(sources::text) <= 131072),
  notes jsonb check (jsonb_typeof(notes) = 'object' and octet_length(notes::text) <= 1048576),
  created_at timestamptz not null default now(),
  started_at timestamptz,
  ended_at timestamptz,
  check ((message_id is null) <> (document_id is null)),
  check ((ended_at is not null) = (state in ('done', 'stopped', 'failed'))),
  unique (org_id, id),
  foreign key (org_id, project_id) references spec_projects (org_id, id) on delete cascade,
  foreign key (message_id) references spec_agent_chat_messages (id) on delete cascade,
  foreign key (org_id, document_id) references spec_documents (org_id, id) on delete cascade
);
create index depth_checks_message_idx on depth_checks (org_id, message_id, created_at desc) where message_id is not null;
create index depth_checks_message_fk_idx on depth_checks (message_id) where message_id is not null;
create index depth_checks_document_idx on depth_checks (org_id, document_id, created_at desc) where document_id is not null;
create index depth_checks_project_idx on depth_checks (org_id, project_id, sources_sha) where notes is not null;
create index depth_checks_agent_job_idx on depth_checks (agent_job_id) where agent_job_id is not null;
create index depth_checks_run_idx on depth_checks (run_id) where run_id is not null;
create index depth_checks_requested_by_idx on depth_checks (requested_by) where requested_by is not null;
-- one at a time of an answer, and of a page
create unique index depth_checks_message_at_work on depth_checks (org_id, message_id) where message_id is not null and state in ('waiting', 'working');
create unique index depth_checks_document_at_work on depth_checks (org_id, document_id) where document_id is not null and state in ('waiting', 'working');
alter table depth_checks enable row level security;
alter table depth_checks force row level security;
create policy org_isolation on depth_checks
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on depth_checks as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on depth_checks as permissive for select to nexgile_backup using (true);
create policy area_limit on depth_checks as restrictive for select to nexgile_app using ((select public.area_open())
  or project_id <> all ((select array(select public.area_projects()))::uuid[]) or document_id in (select public.area_documents()));

create table depth_check_requirements (
  id uuid primary key,
  org_id uuid not null,
  project_id uuid not null,
  check_id uuid not null,
  message_id uuid,
  document_id uuid,
  page_key text not null check (char_length(page_key) between 1 and 60),
  position integer not null check (position >= 0),
  anchor text not null check (char_length(anchor) between 1 and 200),
  title text not null check (char_length(title) <= 1000),
  text_sha text not null check (text_sha ~ '^[0-9a-f]{64}$'),
  course jsonb not null check (jsonb_typeof(course) = 'object' and octet_length(course::text) <= 524288),
  is_done boolean not null default false,
  placed_at timestamptz,
  recorded_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (org_id, id),
  foreign key (org_id, project_id) references spec_projects (org_id, id) on delete cascade,
  foreign key (org_id, check_id) references depth_checks (org_id, id) on delete cascade,
  foreign key (org_id, document_id) references spec_documents (org_id, id) on delete cascade
);
create index depth_check_requirements_check_idx on depth_check_requirements (org_id, check_id, position);
create index depth_check_requirements_message_idx on depth_check_requirements (org_id, message_id, page_key) where message_id is not null;
create index depth_check_requirements_document_idx on depth_check_requirements (org_id, document_id) where document_id is not null;
-- what was looked at already is not looked at again
create index depth_check_requirements_words_idx on depth_check_requirements (org_id, project_id, text_sha) where is_done;
alter table depth_check_requirements enable row level security;
alter table depth_check_requirements force row level security;
create policy org_isolation on depth_check_requirements
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on depth_check_requirements as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on depth_check_requirements as permissive for select to nexgile_backup using (true);
create policy area_limit on depth_check_requirements as restrictive for select to nexgile_app using ((select public.area_open())
  or project_id <> all ((select array(select public.area_projects()))::uuid[]) or document_id in (select public.area_documents()));

alter table spec_agent_chat_messages add column depth_check jsonb check (jsonb_typeof(depth_check) = 'object' and octet_length(depth_check::text) <= 4096);

-- NXT-2 (#2282): several models answer one hard question and judge each other (apps/platform-api/src/specs/several-answers,
-- docs/specs/ask-the-agent.md#ask-several).
--
-- several_answers: one such question. message_id: the answer of its chat, to question_id; what is left
-- of it is that answer's text. models:
-- `[{key, connection, connectionName, model}]`, in the order in which they are called A, B, C and D. counted_usd: what it would cost by the
-- length of the sources and the prices of the models; named_usd: about what was said before, which learns from what the last ones cost; null: no
-- price was known. sources: `{list: [{key, name, marker}], leftOut}`, what all of them read, with the link that
-- stands for it; sources_sha: their words and the question, so that an answer is kept only while the others read the same. course: what was
-- said, `{answers, judgements, result}` (`Course` of apps/platform-api/src/specs/several-answers/store.ts), each with what it cost.
--
-- spec_agent_chat_messages.several_answers: how it stands, as the chat shows it.
--
-- Everything goes with the answer, and so with the chat: only its person reads it. Tenant convention: org_id, row-level security enabled and
-- forced, the org_isolation, platform_roles, backup_read and area_limit policies. Expand only: a new table, and a column that is empty.
create table several_answers (
  id uuid primary key,
  org_id uuid not null,
  project_id uuid not null,
  message_id uuid not null,
  question_id uuid not null,
  requested_by uuid references users (id) on delete set null,
  state text not null default 'waiting' check (state in ('waiting', 'working', 'done', 'stopped', 'failed')),
  reason text check (char_length(reason) between 1 and 60),
  models jsonb not null check (jsonb_typeof(models) = 'array' and jsonb_array_length(models) between 2 and 4 and octet_length(models::text) <= 8192),
  agent_job_id uuid references agent_jobs (id) on delete set null,
  counted_usd numeric(12, 6) check (counted_usd >= 0),
  named_usd numeric(12, 6) check (named_usd >= 0),
  max_cost_usd numeric(12, 6) not null check (max_cost_usd > 0),
  cost_usd numeric(14, 6) not null default 0 check (cost_usd >= 0),
  sources_sha text check (sources_sha ~ '^[0-9a-f]{64}$'),
  sources jsonb not null default '{}'::jsonb check (jsonb_typeof(sources) = 'object' and octet_length(sources::text) <= 131072),
  course jsonb not null default '{}'::jsonb check (jsonb_typeof(course) = 'object' and octet_length(course::text) <= 1048576),
  created_at timestamptz not null default now(),
  started_at timestamptz,
  ended_at timestamptz,
  check ((ended_at is not null) = (state in ('done', 'stopped', 'failed'))),
  unique (org_id, id),
  unique (org_id, message_id),
  foreign key (org_id, project_id) references spec_projects (org_id, id) on delete cascade,
  foreign key (org_id, message_id) references spec_agent_chat_messages (org_id, id) on delete cascade,
  foreign key (org_id, question_id) references spec_agent_chat_messages (org_id, id) on delete cascade
);
create index several_answers_question_idx on several_answers (org_id, question_id);
create index several_answers_project_idx on several_answers (org_id, project_id);
create index several_answers_agent_job_idx on several_answers (agent_job_id) where agent_job_id is not null;
create index several_answers_requested_by_idx on several_answers (requested_by) where requested_by is not null;
-- what the last ones took, for the price that is named before the next one
create index several_answers_cost_idx on several_answers (org_id, ended_at desc) where state = 'done';
alter table several_answers enable row level security;
alter table several_answers force row level security;
create policy org_isolation on several_answers
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on several_answers as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on several_answers as permissive for select to nexgile_backup using (true);
create policy area_limit on several_answers as restrictive for select to nexgile_app
  using ((select public.area_open()) or exists (select 1 from public.spec_agent_chat_messages parent where parent.org_id = several_answers.org_id and parent.id = several_answers.message_id));

alter table spec_agent_chat_messages add column several_answers jsonb check (jsonb_typeof(several_answers) = 'object' and octet_length(several_answers::text) <= 4096);

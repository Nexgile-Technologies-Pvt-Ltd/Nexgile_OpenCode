-- RUL-5: short interviews with people who know the work (apps/platform-api/src/specs/expert-interviews/,
-- docs/specs/expert-interviews.md).
--
-- expert_interviews: the questions for one person in one project. `state`: `preparing` (an agent writes the questions),
-- `draft` (they wait for the editor who asked for them), `sent` (they wait for the person), `stopped`, `done` (nothing is
-- left) and `failed` (no questions came). `feature_ids`: the features it is limited to; empty: every one. `job_id`: the
-- agent job that writes the questions, then the newest one that reads answers. `gaps`, `gaps_answered`: how many gaps the
-- agent was given, and how many of them a file answers. `left_out`: sentences of the agent that rested on nothing the
-- person said. One person has one open interview in a project.
--
-- expert_questions: `kind` says where a question comes from (a gap of its kind, `code`, `own`: the editor's, `further`:
-- about the answer of `follows_id`, one for each, `last`). What it is about: a feature, a rule, an open point. `state`:
-- `waiting`, `answered` and `unknown` (`who_words`, `who_user_id`: who knows it, as the person said). `read_at`: since
-- when an agent has read the answer. `passed_id`: the question somebody else was asked in its place.
--
-- expert_statements: what the agent made of an answer, one sentence each: `new` (a rule), `change` (other words for
-- `rule_id`), `same` (the rule is right) or `reason` (why it is as it is). `state`: `proposed` until the person read it.
-- What became of it: a suggestion, an open point about a rule that the code says otherwise, `written_at` for a rule that
-- was confirmed or got its reason, or `problem`: it waits for the editor (`left`: the editor leaves it out). `landed_at`: since when the accepted words are
-- confirmed in the person's name.
--
-- People become null when they are deleted. Tenant convention: org_id, row-level security enabled and forced, the
-- org_isolation, platform_roles and backup_read policies, indexes starting with org_id; `area_limit` (SGN-7): people with a
-- part of the project are asked nothing and see none of it. Rows go with their project.
-- Expand only.

create table expert_interviews (
  id uuid primary key,
  org_id uuid not null,
  project_id uuid not null,
  expert_user_id uuid references users (id) on delete set null,
  created_by uuid references users (id) on delete set null,
  state text not null default 'preparing' check (state in ('preparing', 'draft', 'sent', 'stopped', 'done', 'failed')),
  feature_ids uuid[] not null default '{}' check (cardinality(feature_ids) <= 100),
  job_id uuid,
  error_code text check (char_length(error_code) between 1 and 100),
  gaps integer not null default 0 check (gaps >= 0),
  gaps_answered integer not null default 0 check (gaps_answered >= 0),
  left_out integer not null default 0 check (left_out >= 0),
  sent_at timestamptz,
  ended_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (org_id, id),
  check (state not in ('sent', 'done') or sent_at is not null),
  foreign key (org_id, project_id) references spec_projects (org_id, id) on delete cascade,
  foreign key (org_id, job_id) references agent_jobs (org_id, id) on delete set null (job_id)
);
create unique index expert_interviews_open_key on expert_interviews (org_id, project_id, expert_user_id) where expert_user_id is not null and state in ('preparing', 'draft', 'sent');
create index expert_interviews_project_idx on expert_interviews (org_id, project_id, created_at desc);
create index expert_interviews_job_idx on expert_interviews (org_id, job_id) where job_id is not null;
create index expert_interviews_expert_idx on expert_interviews (expert_user_id) where expert_user_id is not null;
create index expert_interviews_created_by_idx on expert_interviews (created_by) where created_by is not null;
alter table expert_interviews enable row level security;
alter table expert_interviews force row level security;
create policy org_isolation on expert_interviews
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on expert_interviews as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on expert_interviews as permissive for select to nexgile_backup using (true);
create policy area_limit on expert_interviews as restrictive for select to nexgile_app using ((select public.area_open()) or project_id <> all ((select array(select public.area_projects()))::uuid[]));

create table expert_questions (
  id uuid primary key,
  org_id uuid not null,
  project_id uuid not null,
  interview_id uuid not null,
  position integer not null check (position >= 0),
  kind text not null check (kind in ('point', 'comment', 'rule', 'number', 'area', 'code', 'own', 'further', 'last')),
  question text not null check (char_length(question) between 1 and 400),
  context text not null default '' check (char_length(context) <= 500),
  example text not null default '' check (char_length(example) <= 400),
  options text[] not null default '{}' check (cardinality(options) <= 6),
  document_id uuid,
  rule_id uuid,
  open_point_id uuid,
  follows_id uuid,
  state text not null default 'waiting' check (state in ('waiting', 'answered', 'unknown')),
  option_chosen text check (char_length(option_chosen) between 1 and 200),
  answer text check (char_length(answer) <= 4000),
  who_words text check (char_length(who_words) between 1 and 200),
  who_user_id uuid references users (id) on delete set null,
  answered_at timestamptz,
  read_at timestamptz,
  passed_id uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (org_id, id),
  check ((state = 'waiting') = (answered_at is null)),
  check (state = 'waiting' or state = 'unknown' or answer is not null),
  foreign key (org_id, project_id) references spec_projects (org_id, id) on delete cascade,
  foreign key (org_id, interview_id) references expert_interviews (org_id, id) on delete cascade,
  foreign key (org_id, document_id) references spec_documents (org_id, id) on delete set null (document_id),
  foreign key (org_id, rule_id) references feature_rules (org_id, id) on delete set null (rule_id),
  foreign key (org_id, open_point_id) references open_points (org_id, id) on delete set null (open_point_id),
  foreign key (org_id, follows_id) references expert_questions (org_id, id) on delete cascade,
  foreign key (org_id, passed_id) references expert_questions (org_id, id) on delete set null (passed_id)
);
-- After an answer the agent asks one further question, never more.
create unique index expert_questions_follows_key on expert_questions (org_id, follows_id) where follows_id is not null;
create index expert_questions_interview_idx on expert_questions (org_id, interview_id, position);
create index expert_questions_project_idx on expert_questions (org_id, project_id);
create index expert_questions_document_idx on expert_questions (org_id, document_id) where document_id is not null;
create index expert_questions_rule_idx on expert_questions (org_id, rule_id) where rule_id is not null;
create index expert_questions_open_point_idx on expert_questions (org_id, open_point_id) where open_point_id is not null;
create index expert_questions_passed_idx on expert_questions (org_id, passed_id) where passed_id is not null;
create index expert_questions_who_idx on expert_questions (who_user_id) where who_user_id is not null;
alter table expert_questions enable row level security;
alter table expert_questions force row level security;
create policy org_isolation on expert_questions
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on expert_questions as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on expert_questions as permissive for select to nexgile_backup using (true);
create policy area_limit on expert_questions as restrictive for select to nexgile_app using ((select public.area_open()) or project_id <> all ((select array(select public.area_projects()))::uuid[]));

create table expert_statements (
  id uuid primary key,
  org_id uuid not null,
  project_id uuid not null,
  interview_id uuid not null,
  question_id uuid not null,
  position integer not null check (position >= 0),
  what text not null check (what in ('new', 'change', 'same', 'reason')),
  document_id uuid,
  rule_id uuid,
  section text not null check (section in ('requirements', 'behaviour')),
  text text not null check (char_length(text) between 1 and 4000),
  added text[] not null default '{}' check (cardinality(added) <= 12),
  state text not null default 'proposed' check (state in ('proposed', 'confirmed', 'refused')),
  decided_at timestamptz,
  suggestion_id uuid,
  open_point_id uuid,
  written_at timestamptz,
  problem text check (problem in ('no_feature', 'no_id', 'full', 'overlap', 'reworded', 'refused', 'left')),
  landed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (org_id, id),
  check ((state = 'proposed') = (decided_at is null)),
  check (state = 'confirmed' or (suggestion_id is null and open_point_id is null and written_at is null and problem is null)),
  foreign key (org_id, project_id) references spec_projects (org_id, id) on delete cascade,
  foreign key (org_id, interview_id) references expert_interviews (org_id, id) on delete cascade,
  foreign key (org_id, question_id) references expert_questions (org_id, id) on delete cascade,
  foreign key (org_id, document_id) references spec_documents (org_id, id) on delete set null (document_id),
  foreign key (org_id, rule_id) references feature_rules (org_id, id) on delete set null (rule_id),
  foreign key (org_id, suggestion_id) references spec_suggestions (org_id, id) on delete set null (suggestion_id),
  foreign key (org_id, open_point_id) references open_points (org_id, id) on delete set null (open_point_id)
);
create index expert_statements_interview_idx on expert_statements (org_id, interview_id, position);
create index expert_statements_question_idx on expert_statements (org_id, question_id);
create index expert_statements_project_idx on expert_statements (org_id, project_id);
create index expert_statements_document_idx on expert_statements (org_id, document_id) where document_id is not null;
create index expert_statements_rule_idx on expert_statements (org_id, rule_id) where rule_id is not null;
create index expert_statements_suggestion_idx on expert_statements (org_id, suggestion_id) where suggestion_id is not null;
create index expert_statements_open_point_idx on expert_statements (org_id, open_point_id) where open_point_id is not null;
alter table expert_statements enable row level security;
alter table expert_statements force row level security;
create policy org_isolation on expert_statements
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on expert_statements as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on expert_statements as permissive for select to nexgile_backup using (true);
create policy area_limit on expert_statements as restrictive for select to nexgile_app using ((select public.area_open()) or project_id <> all ((select array(select public.area_projects()))::uuid[]));

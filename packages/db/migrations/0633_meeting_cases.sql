-- SOU-4 (#2254): a decision of a meeting and every criterion that it needs
-- (apps/platform-api/src/specs/meetings/cases.ts, docs/specs/knowledge.md#what-a-decision-needs).
--
-- spec_meeting_points: a criterion that a decision needs is a point of its own below it. decision_id: that decision; null for what the
-- meeting decided itself. document_id null: it goes beside the statement of its decision. case_id: the case of the project's list that it
-- answers. question_id: the question whose answer it is; its quote is then the question with the answer, and it has no second.
-- why: in a few words why something new belongs at this place.
-- cases_job_id, cases_at, cases_problem: of a decision: the agent job that goes through its cases, without a foreign key as with a reading,
-- when it answered, and why it could not start (`{code, reason}`).
--
-- spec_meeting_questions: what a decision leaves open and nobody in the meeting said. answers: the possible ones, each with the criterion that
-- it makes (`[{answer, text}]`). own: the criterion of another answer, with `{answer}` where it goes. state: `open`, `answered`, `sent` (it is
-- in the set of questions set_id, and goes to people), `skipped`. words: the answer as it was given.
--
-- Tenant convention and policies as of 0498: who may not open the file reads neither the question nor its answer.
-- Expand only: a new table, and columns that are null for every point of before. 0634 builds their two indexes.
alter table spec_meeting_points
  add column decision_id uuid,
  add column case_id text check (char_length(case_id) <= 80),
  add column question_id uuid,
  add column why text check (char_length(why) <= 200),
  add column cases_job_id uuid,
  add column cases_at timestamptz,
  add column cases_problem jsonb,
  add constraint spec_meeting_points_decision_fkey foreign key (org_id, decision_id) references spec_meeting_points (org_id, id) on delete cascade;

create table spec_meeting_questions (
  id uuid primary key,
  org_id uuid not null,
  project_id uuid not null,
  reading_id uuid not null,
  file_id uuid not null,
  decision_id uuid not null,
  position integer not null,
  case_id text check (char_length(case_id) <= 80),
  document_id uuid,
  at text check (char_length(at) <= 200),
  text text not null check (char_length(text) between 1 and 500),
  answers jsonb not null check (jsonb_typeof(answers) = 'array'),
  own text check (char_length(own) <= 2000),
  state text not null default 'open' check (state in ('open', 'answered', 'sent', 'skipped')),
  words text check (char_length(words) between 1 and 500),
  answered_by uuid references users (id) on delete set null,
  answered_at timestamptz,
  set_id uuid,
  unique (org_id, id),
  check ((state = 'answered') = (words is not null)),
  foreign key (org_id, reading_id) references spec_meeting_readings (org_id, id) on delete cascade,
  foreign key (org_id, project_id) references spec_projects (org_id, id) on delete cascade,
  foreign key (org_id, file_id) references knowledge_files (org_id, id) on delete cascade,
  foreign key (org_id, decision_id) references spec_meeting_points (org_id, id) on delete cascade,
  foreign key (org_id, document_id) references spec_documents (org_id, id) on delete set null (document_id),
  foreign key (org_id, set_id) references question_sets (org_id, id) on delete set null (set_id)
);
create index spec_meeting_questions_reading_idx on spec_meeting_questions (org_id, reading_id, position);
create index spec_meeting_questions_project_idx on spec_meeting_questions (org_id, project_id);
create index spec_meeting_questions_file_idx on spec_meeting_questions (org_id, file_id);
create index spec_meeting_questions_decision_idx on spec_meeting_questions (org_id, decision_id);
create index spec_meeting_questions_document_idx on spec_meeting_questions (org_id, document_id) where document_id is not null;
create index spec_meeting_questions_set_idx on spec_meeting_questions (org_id, set_id) where set_id is not null;
create index spec_meeting_questions_answered_by_idx on spec_meeting_questions (answered_by) where answered_by is not null;

alter table spec_meeting_points
  add constraint spec_meeting_points_question_fkey foreign key (org_id, question_id) references spec_meeting_questions (org_id, id) on delete set null (question_id);

alter table spec_meeting_questions enable row level security;
alter table spec_meeting_questions force row level security;
create policy org_isolation on spec_meeting_questions
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on spec_meeting_questions as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on spec_meeting_questions as permissive for select to nexgile_backup using (true);
create policy private_area on spec_meeting_questions as restrictive for select to nexgile_app using ((select public.private_areas_open()) or project_id not in (select public.private_areas_shut()));
create policy kept_from_model on spec_meeting_questions as restrictive for select to nexgile_app using ((select coalesce(current_setting('app.model', true), '')) = '' or exists (select 1 from public.knowledge_files f where f.org_id = spec_meeting_questions.org_id and f.id = spec_meeting_questions.file_id));
create policy source_readers on spec_meeting_questions as restrictive for select to nexgile_app using ((select current_setting('app.file_reader', true)) = 'platform' or exists (select 1 from public.knowledge_files f where f.org_id = spec_meeting_questions.org_id and f.id = spec_meeting_questions.file_id));
create policy area_limit on spec_meeting_questions as restrictive for select to nexgile_app using ((select public.area_open()) or project_id <> all ((select array(select public.area_projects()))::uuid[]) or (file_id in (select public.area_files()) and (document_id is null or document_id in (select public.area_documents()))));

-- DAT-6 (#2008): whether an answer out of the tables of a company was right (docs/agents/questions.md, "Was that right?";
-- apps/platform-api/src/studio/answers/). Somebody tries an agent in Studio and says it below the answer.
--
-- studio_answer_marks: tool_hash: the SHA-256 of the key of the read in the try that gave the rows. person_id: who said it; each person has one word
-- for each answer. what: of an answer that was not right, what was wrong with it. about: the entries of the business map whose meaning it is about, as
-- `number/turnover`: whoever answers for them is told. example: of a right answer, the entry of the kind `example` that came of it, or the one that
-- it follows already. said_encrypted: as JSON, encrypted with the organisation's key: the step and the read, the question, the query, and what the
-- person wrote. try_id: the try is deleted after 30 days, and an answer that was not right stays until somebody has looked at it (done_at, done_by), at
-- the most a year.
--
-- studio_tries.examples: the examples of right answers that the answer of a try followed, for how often each is used.
--
-- Tenant convention: org_id, row-level security enabled and forced, the org_isolation, platform_roles, backup_read, guest_limit and
-- project_access policies, keys starting with org_id. Expand only: one new table, and a column with a default.
create table studio_answer_marks (
  org_id uuid not null,
  id uuid not null,
  project_id uuid not null,
  try_id uuid,
  tool_hash bytea not null check (octet_length(tool_hash) = 32),
  person_id uuid references users(id) on delete set null,
  is_right boolean not null,
  what text check (what in ('number', 'time', 'rows')),
  about text[] not null check (cardinality(about) <= 20),
  example text collate "C" check (length(example) between 1 and 64),
  said_encrypted bytea not null check (octet_length(said_encrypted) <= 131072),
  version integer not null check (version >= 1),
  at timestamptz not null,
  done_at timestamptz,
  done_by uuid references users(id) on delete set null,
  primary key (org_id, id),
  check (is_right = (what is null)),
  check (is_right or example is null),
  constraint studio_answer_marks_answer unique (org_id, try_id, tool_hash, person_id),
  foreign key (org_id, project_id) references studio_projects (org_id, id) on delete cascade,
  foreign key (org_id, try_id) references studio_tries (org_id, id) on delete set null (try_id)
);
create index studio_answer_marks_open on studio_answer_marks (org_id, project_id, id desc) where not is_right and done_at is null;
create index studio_answer_marks_project on studio_answer_marks (org_id, project_id);
create index studio_answer_marks_person on studio_answer_marks (person_id) where person_id is not null;
create index studio_answer_marks_done_by on studio_answer_marks (done_by) where done_by is not null;
create index studio_answer_marks_at on studio_answer_marks (at);
alter table studio_answer_marks enable row level security;
alter table studio_answer_marks force row level security;
create policy org_isolation on studio_answer_marks
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on studio_answer_marks as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on studio_answer_marks as permissive for select to nexgile_backup using (true);
create policy guest_limit on studio_answer_marks as restrictive for select to nexgile_app using ((select public.guest_open()));
create policy project_access on studio_answer_marks as restrictive for select to nexgile_app
  using ((select public.studio_projects_open()) or project_id not in (select public.studio_projects_shut()));

alter table studio_tries add column examples text[] not null default '{}';
-- studio_tries_examples, for the tries that used an example: 0568 builds it, because the table is there already and people write to it meanwhile.

-- SCP-6: questions for each role, answered in their own time, and merged (apps/platform-api/src/specs/question-sets/,
-- docs/specs/question-sets.md).
--
-- question_sets: what one role is asked, with an introduction and the last day of an answer. `proposed`: an agent wrote it
-- and nobody sent it; `draft`: a person did; `open`: sent, and answered until the end of due_on (a UTC day); `closed`.
-- closed_by is null when the day was over. told_done_at: whoever sent it was told that it is answered or closed.
--
-- question_set_questions: its questions in their order. same_key stands for the words, the kind, the options and the unit:
-- the same question in two sets of a project is one question when the answers are put side by side. `becomes` is the
-- requirement that the answer makes, with {answer} in its place; document_id the document it goes into, open_point_id
-- the open point it came from.
--
-- question_set_people: who is asked. A member of the organisation (user_id), or somebody outside it by their address
-- (email), who becomes a guest (SGN-2) when they open their link; user_id is then theirs and the address goes. asked_by who
-- added them, passed_by the person of the set who said that they know. ended_at: they are asked no more, and what they
-- answered stays. reminders: 1 after the one before the last day, 2 after the one on it; reminded_at the last one.
-- finished_at: when they had answered everything they were asked by then.
--
-- question_asks: one row for each question and person, with the newest answer. value_key stands for the answer: two with
-- the same key say the same. passed_to: in words, who would know (a guest is shown no names of the organisation);
-- passed_to_user: the member who was asked it instead.
--
-- question_outcomes: what became of the answers to a question: a requirement that was suggested, an open point, or
-- settled by a person. answers_key stands for the answers it was made from, so that one that came later is seen.
-- created_by is null for an open point that was made because the answers differ.
--
-- org_guest_grants.question_person_id: a guest may see the questions of one person of a set, and nothing else. The checks
-- of what an access is about get a third kind; they allow every row the old ones did, so they are added `not valid` and
-- validated afterwards, as 0163 does. `guest_documents_of` joins by the spec or the document and answers nothing for it.
--
-- People become null when they are deleted. Tenant convention: org_id, row-level security enabled and forced, the
-- org_isolation, platform_roles, backup_read and area_limit policies, indexes starting with org_id. Rows go with their project and set.
-- Expand only.

create table question_sets (
  id uuid primary key,
  org_id uuid not null references organizations(id) on delete cascade,
  project_id uuid not null,
  state text not null check (state in ('proposed', 'draft', 'open', 'closed')),
  title text not null check (char_length(title) between 1 and 200),
  intro text check (char_length(intro) between 1 and 4000),
  for_role text check (char_length(for_role) between 1 and 100),
  due_on date,
  created_by uuid references users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  sent_by uuid references users(id) on delete set null,
  sent_at timestamptz,
  closed_by uuid references users(id) on delete set null,
  closed_at timestamptz,
  told_done_at timestamptz,
  unique (org_id, id),
  check ((sent_at is null) = (state in ('proposed', 'draft'))),
  check ((closed_at is null) = (state <> 'closed')),
  check (sent_at is null or due_on is not null),
  foreign key (org_id, project_id) references spec_projects (org_id, id) on delete cascade
);
create index question_sets_project_idx on question_sets (org_id, project_id, state);
create index question_sets_due_idx on question_sets (due_on) where state = 'open';
create index question_sets_created_by_idx on question_sets (created_by) where created_by is not null;
create index question_sets_sent_by_idx on question_sets (sent_by) where sent_by is not null;
create index question_sets_closed_by_idx on question_sets (closed_by) where closed_by is not null;

create table question_set_questions (
  id uuid primary key,
  org_id uuid not null,
  set_id uuid not null,
  position smallint not null check (position >= 1),
  kind text not null check (kind in ('choice', 'choices', 'text', 'number')),
  body text not null check (char_length(body) between 1 and 500),
  help text check (char_length(help) between 1 and 1000),
  options text[] not null default '{}' check (cardinality(options) <= 12),
  unit text check (char_length(unit) between 1 and 40),
  becomes text check (char_length(becomes) between 1 and 1000),
  same_key text not null check (same_key ~ '^[0-9a-f]{64}$'),
  document_id uuid,
  open_point_id uuid,
  unique (org_id, id),
  unique (org_id, set_id, position),
  check ((kind in ('choice', 'choices')) = (cardinality(options) >= 2)),
  check (unit is null or kind = 'number'),
  foreign key (org_id, set_id) references question_sets (org_id, id) on delete cascade,
  foreign key (org_id, document_id) references spec_documents (org_id, id) on delete set null (document_id),
  foreign key (org_id, open_point_id) references open_points (org_id, id) on delete set null (open_point_id)
);
create index question_set_questions_same_idx on question_set_questions (org_id, same_key);
create index question_set_questions_document_idx on question_set_questions (org_id, document_id) where document_id is not null;
create index question_set_questions_open_point_idx on question_set_questions (org_id, open_point_id) where open_point_id is not null;

create table question_set_people (
  id uuid primary key,
  org_id uuid not null,
  set_id uuid not null,
  user_id uuid references users(id) on delete set null,
  email citext check (length(email) between 3 and 320),
  outside boolean not null default false,
  asked_by uuid references users(id) on delete set null,
  passed_by uuid references users(id) on delete set null,
  created_at timestamptz not null default now(),
  ended_at timestamptz,
  reminders smallint not null default 0 check (reminders between 0 and 2),
  reminded_at timestamptz,
  finished_at timestamptz,
  unique (org_id, id),
  check (email is null or (outside and user_id is null)),
  foreign key (org_id, set_id) references question_sets (org_id, id) on delete cascade
);
create unique index question_set_people_user_key on question_set_people (org_id, set_id, user_id) where user_id is not null;
create unique index question_set_people_email_key on question_set_people (org_id, set_id, email) where email is not null;
create index question_set_people_user_idx on question_set_people (user_id) where user_id is not null;
create index question_set_people_asked_by_idx on question_set_people (asked_by) where asked_by is not null;
create index question_set_people_passed_by_idx on question_set_people (passed_by) where passed_by is not null;

create table question_asks (
  id uuid primary key,
  org_id uuid not null,
  set_id uuid not null,
  question_id uuid not null,
  person_id uuid not null,
  state text not null default 'waiting' check (state in ('waiting', 'answered', 'unknown', 'passed')),
  chosen smallint[] not null default '{}' check (cardinality(chosen) <= 12),
  other text check (char_length(other) between 1 and 500),
  number numeric(20, 6),
  words text check (char_length(words) between 1 and 4000),
  note text check (char_length(note) between 1 and 2000),
  value_key text check (value_key ~ '^[0-9a-f]{64}$'),
  passed_to text check (char_length(passed_to) between 1 and 200),
  passed_to_user uuid references users(id) on delete set null,
  answered_at timestamptz,
  created_at timestamptz not null default now(),
  unique (org_id, id),
  unique (org_id, question_id, person_id),
  check ((state = 'answered') = (value_key is not null)),
  check ((state = 'waiting') = (answered_at is null)),
  foreign key (org_id, set_id) references question_sets (org_id, id) on delete cascade,
  foreign key (org_id, question_id) references question_set_questions (org_id, id) on delete cascade,
  foreign key (org_id, person_id) references question_set_people (org_id, id) on delete cascade
);
create index question_asks_set_idx on question_asks (org_id, set_id);
create index question_asks_person_idx on question_asks (org_id, person_id);
create index question_asks_passed_to_user_idx on question_asks (passed_to_user) where passed_to_user is not null;

create table question_outcomes (
  id uuid primary key,
  org_id uuid not null,
  project_id uuid not null,
  same_key text not null check (same_key ~ '^[0-9a-f]{64}$'),
  kind text not null check (kind in ('requirement', 'open_point', 'settled')),
  answers_key text not null check (answers_key ~ '^[0-9a-f]{64}$'),
  document_id uuid,
  suggestion_id uuid,
  open_point_id uuid,
  note text check (char_length(note) between 1 and 2000),
  created_by uuid references users(id) on delete set null,
  created_at timestamptz not null default now(),
  foreign key (org_id, project_id) references spec_projects (org_id, id) on delete cascade,
  foreign key (org_id, document_id) references spec_documents (org_id, id) on delete set null (document_id),
  foreign key (org_id, suggestion_id) references spec_suggestions (org_id, id) on delete set null (suggestion_id),
  foreign key (org_id, open_point_id) references open_points (org_id, id) on delete set null (open_point_id)
);
create index question_outcomes_same_idx on question_outcomes (org_id, project_id, same_key, created_at desc);
create index question_outcomes_document_idx on question_outcomes (org_id, document_id) where document_id is not null;
create index question_outcomes_suggestion_idx on question_outcomes (org_id, suggestion_id) where suggestion_id is not null;
create index question_outcomes_open_point_idx on question_outcomes (org_id, open_point_id) where open_point_id is not null;
create index question_outcomes_created_by_idx on question_outcomes (created_by) where created_by is not null;

do $$
declare t text;
begin
  foreach t in array array['question_sets', 'question_set_questions', 'question_set_people', 'question_asks', 'question_outcomes'] loop
    execute format('alter table %I enable row level security', t);
    execute format('alter table %I force row level security', t);
    execute format('create policy org_isolation on %I using (org_id = nullif(current_setting(''app.org_id'', true), '''')::uuid) with check (org_id = nullif(current_setting(''app.org_id'', true), '''')::uuid)', t);
    execute format('create policy platform_roles on %I as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true)', t);
    execute format('create policy backup_read on %I as permissive for select to nexgile_backup using (true)', t);
  end loop;
end $$;

-- Somebody who sees a part of the project only (0293, 0294) can be asked too, and so can a guest with a role on a project (0301):
-- of question sets they are shown the ones they are asked in, with their own questions and answers, and nothing of what others
-- say. Such a guest sees none of the others' in their own project either: who is asked there may be somebody else's guest.
create function area_asked_sets() returns setof uuid language sql stable security definer set search_path = pg_catalog, public as $$
  select p.set_id from public.question_set_people p where p.org_id = public.limited_list_org() and p.user_id = public.area_viewer() and p.ended_at is null
$$;
revoke all on function area_asked_sets() from public;
grant execute on function area_asked_sets() to nexgile_app;
alter function area_asked_sets() cost 1 rows 20;

create policy area_limit on question_sets as restrictive for select to nexgile_app using ((select public.area_open())
  or ((select public.guest_open()) and project_id <> all ((select array(select public.area_projects()))::uuid[])) or id in (select public.area_asked_sets()));
create policy area_limit on question_outcomes as restrictive for select to nexgile_app using ((select public.area_open())
  or ((select public.guest_open()) and project_id <> all ((select array(select public.area_projects()))::uuid[])));
create policy area_limit on question_set_people as restrictive for select to nexgile_app using ((select public.area_open())
  or user_id = (select public.area_viewer()) or ((select public.guest_open()) and exists (select 1 from public.question_sets s where s.org_id = question_set_people.org_id
    and s.id = question_set_people.set_id and s.project_id <> all ((select array(select public.area_projects()))::uuid[]))));
create policy area_limit on question_asks as restrictive for select to nexgile_app using ((select public.area_open())
  or exists (select 1 from public.question_set_people p where p.org_id = question_asks.org_id and p.id = question_asks.person_id));
create policy area_limit on question_set_questions as restrictive for select to nexgile_app using ((select public.area_open())
  or exists (select 1 from public.question_asks a where a.org_id = question_set_questions.org_id and a.question_id = question_set_questions.id)
  or ((select public.guest_open()) and exists (select 1 from public.question_sets s where s.org_id = question_set_questions.org_id
    and s.id = question_set_questions.set_id and s.project_id <> all ((select array(select public.area_projects()))::uuid[]))));

alter table org_guest_grants add column question_person_id uuid;
alter table org_guest_grants add constraint org_guest_grants_question_person_fkey
  foreign key (org_id, question_person_id) references question_set_people (org_id, id) on delete cascade not valid;
alter table org_guest_grants validate constraint org_guest_grants_question_person_fkey;
alter table org_guest_grants drop constraint org_guest_grants_target_check;
alter table org_guest_grants add constraint org_guest_grants_target_check check (num_nonnulls(spec_id, document_id, question_person_id) <= 1) not valid;
alter table org_guest_grants validate constraint org_guest_grants_target_check;
alter table org_guest_grants drop constraint org_guest_grants_role_check;
alter table org_guest_grants add constraint org_guest_grants_role_check
  check (case when question_person_id is not null then role = 'viewer' when spec_id is null and document_id is null then role in ('viewer', 'commenter', 'editor')
    else role in ('viewer', 'commenter', 'approver') end) not valid;
alter table org_guest_grants validate constraint org_guest_grants_role_check;

-- An access that names neither a spec nor a document is one to the whole project (0301), unless it names somebody's questions:
-- the three functions that look for such an access, as they were, with that condition. The index that keeps a guest to one of
-- them for each project gets it in the next migration.
create or replace function guest_projects_of(p_org uuid, p_user uuid) returns table (org_id uuid, project_id uuid, role text, guest_id uuid, email_domain text, ends_at timestamptz)
language sql stable security definer set search_path = pg_catalog, public as $$
  select gr.org_id, gr.project_id, case when public.project_read_only(gr.org_id, gr.project_id) then 'viewer' else gr.role end, g.guest_id, g.email_domain, gr.ends_at
  from public.guest_stays_of(p_org, p_user) g
  join public.org_guest_grants gr on gr.org_id = g.org_id and gr.guest_id = g.guest_id and gr.ended_at is null and gr.paused_at is null and gr.ends_at > now()
    and gr.spec_id is null and gr.document_id is null and gr.question_person_id is null
  join public.spec_projects p on p.org_id = gr.org_id and p.id = gr.project_id and p.archived_at is null and p.kind = 'project'
$$;

create or replace function guests_of_project(p_project uuid) returns table (user_id uuid, role text, email_domain text)
language sql stable security definer set search_path = pg_catalog, public as $$
  select s.user_id, case when public.project_read_only(gr.org_id, gr.project_id) then 'viewer' else gr.role end, s.email_domain
  from public.org_guest_grants gr
  join public.org_guests g on g.org_id = gr.org_id and g.id = gr.guest_id and g.ended_at is null
  join public.guest_stays_of(gr.org_id, g.user_id) s on s.guest_id = g.id
  join public.spec_projects p on p.org_id = gr.org_id and p.id = gr.project_id and p.archived_at is null
  where gr.org_id = public.limited_list_org() and gr.project_id = p_project and gr.ended_at is null and gr.paused_at is null and gr.ends_at > now()
    and gr.spec_id is null and gr.document_id is null and gr.question_person_id is null
$$;

create or replace function guest_open() returns boolean
language plpgsql stable parallel safe security definer set search_path = pg_catalog, public cost 1 as $$
declare
  v_user uuid := coalesce(nullif(current_setting('app.user_id', true), ''), nullif(current_setting('app.reader_id', true), ''))::uuid;
begin
  if v_user is null then return true; end if;
  return not exists (
    select 1 from public.org_guests g
    join public.org_guest_grants gr on gr.org_id = g.org_id and gr.guest_id = g.id and gr.ended_at is null and gr.spec_id is null and gr.document_id is null and gr.question_person_id is null
    where g.org_id = nullif(current_setting('app.org_id', true), '')::uuid and g.user_id = v_user and g.ended_at is null
      and not exists (select 1 from public.memberships m where m.org_id = g.org_id and m.user_id = g.user_id));
end
$$;

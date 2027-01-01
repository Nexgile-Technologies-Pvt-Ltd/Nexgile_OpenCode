-- PRV-2 (#2477): how right the company map is (apps/platform-api/src/company-map/quality, docs/cloud/company-map-quality.md).
--
-- company_map_questions: a question whose answer somebody knows. id: made by whoever writes, so that the same one sent twice is there once. known: a number, rows, or that nobody can know it;
--   it is a value of a source that a person wrote down, so it is for the same people as the source, and in no log and no audit row. page_id: a kept answer that is counted again each time
--   in place of it; null beside kind `page`: that one is gone. needs: the sources that an answer needs, by their keys, as in company_map_entries: whoever may not ask one of them does not see
--   the question. revision, changed_at: of the question, its known answer and its sources.
--
-- company_map_measures: that the questions were asked again. why: a person, a new version of the map or a new model. person_id: whose rights and whose money. state: waiting (it goes on, or
--   waits for a worker), done, failed, stopped; ended: why it ended early. version, version_at: of the map that was asked. model: null when there was none, and then what was counted before
--   is counted again in the same way. time_zone: for "today" in a question. held_by, held_until, tries, next_try_at: which worker has it; when that one is gone, another one goes on.
--
-- company_map_measured: one question of a measurement, written when it begins. verdict null: it is not asked yet. ask_id: its row in company_map_asked while it is asked, so that a worker that
--   was stopped is followed by one that goes on with the same question. verdict: right, wrong, open (no number, though there is one), failed (nobody can say). is_warned: a wrong number
--   that said that something is not sure. why: the reason. connection_id, plan: how it was counted, as in company_map_asked. Never a number, a row or a word of an answer.
--
-- company_map_asked.measured: the question belongs to a measurement. It is in nobody's list, and goes when its result is written.
--
-- Tenant convention: org_id, row-level security enabled and forced, the org_isolation, platform_roles, backup_read and guest_limit policies, keys starting with org_id.
-- Expand only: three new tables that the release before this one does not know, and a column with a default.
create table company_map_questions (
  org_id uuid not null references organizations (id) on delete cascade,
  id uuid not null,
  question text not null check (char_length(question) between 1 and 1000),
  known jsonb not null check (jsonb_typeof(known) = 'object'),
  page_id uuid,
  needs text[] not null default '{}',
  revision integer not null default 1 check (revision >= 1),
  added_by uuid references users (id) on delete set null,
  added_at timestamptz not null,
  changed_at timestamptz not null,
  primary key (org_id, id),
  foreign key (org_id, page_id) references data_pages (org_id, id) on delete set null (page_id),
  check (page_id is null or known ->> 'kind' = 'page')
);
create index company_map_questions_order_idx on company_map_questions (org_id, added_at desc, id desc);
create index company_map_questions_page_idx on company_map_questions (org_id, page_id) where page_id is not null;
create index company_map_questions_added_by_idx on company_map_questions (added_by) where added_by is not null;

create table company_map_measures (
  org_id uuid not null references organizations (id) on delete cascade,
  id uuid not null,
  why text not null check (why in ('person', 'version', 'model')),
  person_id uuid references users (id) on delete set null,
  state text not null check (state in ('waiting', 'done', 'failed', 'stopped')),
  ended text check (char_length(ended) between 1 and 40),
  version integer check (version >= 1),
  version_at timestamptz,
  model text check (char_length(model) between 1 and 300),
  time_zone text not null check (char_length(time_zone) between 1 and 100),
  tries integer not null default 0 check (tries >= 0),
  held_by text check (char_length(held_by) between 1 and 100),
  held_until timestamptz,
  next_try_at timestamptz,
  created_at timestamptz not null,
  ended_at timestamptz,
  primary key (org_id, id),
  check ((state = 'waiting') = (next_try_at is not null)),
  check ((state = 'waiting') = (ended_at is null)),
  check ((version is null) = (version_at is null))
);
-- a person has one at a time
create unique index company_map_measures_waiting_idx on company_map_measures (org_id, person_id) where state = 'waiting';
create index company_map_measures_due_idx on company_map_measures (next_try_at) where state = 'waiting';
create index company_map_measures_order_idx on company_map_measures (org_id, created_at desc, id desc);
create index company_map_measures_person_idx on company_map_measures (person_id) where person_id is not null;
create index company_map_measures_ended_idx on company_map_measures (ended_at) where ended_at is not null;

create table company_map_measured (
  org_id uuid not null,
  measure_id uuid not null,
  question_id uuid not null,
  question_revision integer not null check (question_revision >= 1),
  ask_id uuid not null,
  verdict text check (verdict in ('right', 'wrong', 'open', 'failed')),
  is_warned boolean not null default false,
  why text check (char_length(why) between 1 and 40),
  connection_id uuid,
  plan jsonb check (jsonb_typeof(plan) = 'object'),
  usd numeric(14, 6) check (usd >= 0),
  rounds integer not null default 0 check (rounds >= 0),
  measured_at timestamptz,
  primary key (org_id, measure_id, question_id),
  foreign key (org_id, measure_id) references company_map_measures (org_id, id) on delete cascade,
  foreign key (org_id, question_id) references company_map_questions (org_id, id) on delete cascade,
  foreign key (org_id, connection_id) references data_connections (org_id, id) on delete cascade,
  check ((verdict is null) = (measured_at is null)),
  check ((plan is null) = (connection_id is null)),
  check (verdict is not null or plan is null)
);
create index company_map_measured_question_idx on company_map_measured (org_id, question_id, measured_at desc) where verdict is not null;
create index company_map_measured_connection_idx on company_map_measured (org_id, connection_id) where connection_id is not null;

alter table company_map_asked add column measured boolean not null default false;

do $$
declare
  name text;
begin
  foreach name in array array['company_map_questions', 'company_map_measures', 'company_map_measured'] loop
    execute format('alter table %I enable row level security', name);
    execute format('alter table %I force row level security', name);
    execute format('create policy org_isolation on %I using (org_id = nullif(current_setting(''app.org_id'', true), '''')::uuid) with check (org_id = nullif(current_setting(''app.org_id'', true), '''')::uuid)', name);
    execute format('create policy platform_roles on %I as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true)', name);
    execute format('create policy backup_read on %I as permissive for select to nexgile_backup using (true)', name);
    execute format('create policy guest_limit on %I as restrictive for select to nexgile_app using ((select public.guest_open()))', name);
  end loop;
end $$;

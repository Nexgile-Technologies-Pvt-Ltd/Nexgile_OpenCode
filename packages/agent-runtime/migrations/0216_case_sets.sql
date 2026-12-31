-- 0216_case_sets: many real cases become tests in one go (EVA-6, #2191). docs/agents/case-tests.md#many-at-once
--
-- A set names the runs that somebody chose and says what became of each of them. Its tests stand in `case_tests` like every other one: encrypted with the
-- key of their case, with the two people of the set, and gone with the data of the case. So nothing in these two tables is of a person of a case.
create table case_sets (
  area_id text not null references areas (id),
  id uuid not null,                                -- of whoever asks: the same one twice is one set
  name text not null check (length(name) between 1 and 200),
  package text not null,
  made_by text not null references people (id),
  made_at timestamptz not null,
  chosen jsonb not null check (jsonb_typeof(chosen) = 'object'), -- how the runs were chosen: the filter with its times as they were then, and never what was searched for
  plan text not null check (plan in ('lot', 'results', 'reasons', 'kinds', 'marked', 'corrected')),
  found int not null check (found >= 0),           -- so many runs the filter found, or were named
  able int not null check (able >= 1),             -- of so many of them a test can be made
  left_out jsonb not null default '{}' check (jsonb_typeof(left_out) = 'object'), -- the others, by the reason
  runs int not null check (runs between 1 and 500), -- so many were drawn
  state text not null default 'making' check (state in ('making', 'draft', 'asked', 'agreed', 'sent')), -- as `case_tests`; making: a program reads the runs
  revision int not null default 1 check (revision > 0), -- of each change: two people do not write over each other
  changed_at timestamptz not null,
  read int not null default 0 check (read >= 0),   -- while it is made: so many runs are read
  taken_by text,                                   -- the program that works on it
  taken_until timestamptz,
  tries int not null default 0 check (tries >= 0), -- so often something broke, one time after the other
  problem text,                                    -- why nobody works on it now, or why Studio did not take it
  next_at timestamptz,                             -- and until when
  moved int,                                       -- by how many days the dates of most cases moved. Null: they stay
  replaced jsonb not null default '[]' check (jsonb_typeof(replaced) = 'array'), -- how many values of each kind, and two made-up ones to look at
  covered jsonb check (jsonb_typeof(covered) = 'object'), -- the rules, tools and results that the package has: which of them a test touches is counted anew each time
  asked_by text references people (id),
  asked_at timestamptz,
  returned_by text references people (id),
  returned_at timestamptz,
  why_in uuid,                                     -- why it came back stands in this test, encrypted with the key of its case
  agreed_by text references people (id),
  agreed_at timestamptz,
  tried_at timestamptz,                            -- since then a part of it can be in Studio
  sent_at timestamptz,
  primary key (area_id, id),
  check ((state in ('making', 'draft')) = (asked_by is null)),
  check ((asked_by is null) = (asked_at is null)),
  check ((returned_by is null) = (returned_at is null)),
  check ((state in ('agreed', 'sent')) = (agreed_by is not null)),
  check ((agreed_by is null) = (agreed_at is null)),
  check (agreed_by <> asked_by),
  check ((state = 'sent') = (sent_at is not null)),
  check ((taken_by is null) = (taken_until is null))
);
create index case_sets_newest_idx on case_sets (area_id, made_at desc, id desc);
create index case_sets_open_idx on case_sets (area_id, made_at) where state in ('making', 'agreed');

-- What became of each run. It goes with the record of the run.
create table case_set_runs (
  area_id text not null,
  set_id uuid not null,
  run_id text not null,
  place int not null check (place >= 1),           -- in this order they were drawn
  state text not null default 'waits' check (state in ('waits', 'made', 'double', 'cannot', 'left_out')),
  reason text,                                     -- why it cannot be a test, or why it was left out
  test_id uuid,                                    -- in `case_tests`
  same_as text,                                    -- the run of the set whose double this is; of a test: the run in which the same came in and that ended in another way
  says text check (says in ('confirmed', 'corrected', 'wrong', 'taken_back', 'open')), -- what a person has said about how it ended
  workflow text,
  version text,                                    -- of the release with which it worked
  result text,
  touched text[] not null default '{}',            -- what of the package it uses: `rule:…`, `read:…`, `action:…`, `result:…`
  notes text[] not null default '{}',              -- what a test cannot hold of it
  asks boolean not null default false,             -- a rule of the area wants that a person looks at it
  primary key (area_id, set_id, run_id),
  foreign key (area_id, set_id) references case_sets (area_id, id) on delete cascade,
  foreign key (area_id, run_id) references runs (area_id, id),
  check (state <> 'double' or same_as is not null),
  check ((state = 'made') = (test_id is not null)),
  check ((state in ('cannot', 'left_out')) = (reason is not null))
);
create unique index case_set_runs_place_idx on case_set_runs (area_id, set_id, place);
create index case_set_runs_run_idx on case_set_runs (area_id, run_id);

-- Which tests of a set a person has opened. Before somebody asks for the second look, or agrees, they have looked at ten.
create table case_set_looks (
  area_id text not null,
  set_id uuid not null,
  person_id text not null references people (id),
  test_id uuid not null,
  at timestamptz not null,
  primary key (area_id, set_id, person_id, test_id),
  foreign key (area_id, set_id) references case_sets (area_id, id) on delete cascade
);

-- Of a test that belongs to a set: it is changed, agreed to and given out with all others of it.
alter table case_tests add column set_id uuid;

grant select, insert, update, delete on case_sets, case_set_runs, case_set_looks to nexgile_agents;
do $$
declare
  named text;
begin
  foreach named in array array['case_sets', 'case_set_runs', 'case_set_looks'] loop
    execute format('alter table %I enable row level security', named);
    execute format('alter table %I force row level security', named);
    execute format($policy$create policy one_area on %I
      using (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*')
      with check (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*')$policy$, named);
  end loop;
end
$$;

-- Whoever asked for a set is told when it is made.
alter table notices drop constraint notices_about_check;
alter table notices add constraint notices_about_check check (about in ('approval', 'question', 'stop', 'map', 'page', 'harm', 'base', 'round', 'case_set'));

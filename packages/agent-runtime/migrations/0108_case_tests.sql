-- 0108_case_tests: a test out of a real case, until it is in Studio (QUA-3, #2043). docs/agents/case-tests.md
--
-- One person makes it and says what would have been right, and another one agrees: the database holds that they are two. What it says is
-- encrypted with the key of its case. When the data of the case is deleted, a test that is not in Studio yet goes too.

create table case_tests (
  area_id text not null,
  id uuid not null,
  run_id text not null,
  package text not null,
  version text not null,                           -- of the release with which the run worked
  release_digest text not null,
  state text not null default 'draft' check (state in ('draft', 'asked', 'agreed', 'sent')), -- asked: for the second look; agreed: it goes to Studio
  revision int not null default 1 check (revision > 0), -- of each change: two people do not write over each other
  body bytea,                                      -- the case with its marks, what is behind each of them, and what a person said. Null: its data is deleted
  made_by text not null references people (id),
  made_at timestamptz not null,
  changed_at timestamptz not null,
  asked_by text references people (id),
  asked_at timestamptz,
  returned_by text references people (id),         -- after the second look it came back. Why stands in the body
  returned_at timestamptz,
  agreed_by text references people (id),
  agreed_at timestamptz,
  tried_at timestamptz,                            -- since then it can be in Studio
  next_at timestamptz,                             -- not before then Studio is asked again
  problem text,                                    -- why Studio did not take it the last time
  sent_at timestamptz,
  primary key (area_id, id),
  foreign key (area_id, run_id) references runs (area_id, id),
  check ((state = 'draft') = (asked_by is null)),
  check ((asked_by is null) = (asked_at is null)),
  check ((returned_by is null) = (returned_at is null)),
  check ((state in ('agreed', 'sent')) = (agreed_by is not null)),
  check ((agreed_by is null) = (agreed_at is null)),
  check (agreed_by <> asked_by),
  check ((state = 'sent') = (sent_at is not null)),
  check (body is not null or state = 'sent')
);
create unique index case_tests_open_idx on case_tests (area_id, run_id) where state <> 'sent';
create index case_tests_run_idx on case_tests (area_id, run_id);
create index case_tests_made_idx on case_tests (area_id, made_at desc, id desc);
create index case_tests_agreed_idx on case_tests (next_at) where state = 'agreed';

grant select, insert, update, delete on case_tests to nexgile_agents;
alter table case_tests enable row level security;
alter table case_tests force row level security;
create policy one_area on case_tests
  using (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*')
  with check (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*');

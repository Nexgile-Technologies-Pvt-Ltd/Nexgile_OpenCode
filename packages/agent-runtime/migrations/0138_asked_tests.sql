-- 0138_asked_tests: the tests of a package that somebody wants again because the models of the area are other ones now (CNX-2, #2010).
-- docs/agents/models.md#whose-tests-have-to-run-again
--
-- The Runtime asks Studio, and Studio orders them for an area for tests of this Runtime. The id is that of the order too: whoever runs it finds here with
-- the models of which area.
create table asked_tests (
  area_id text not null references areas (id),
  id uuid not null,
  package text not null,
  version text not null,                           -- of the release that was active then
  release_digest text not null,
  place text not null,                             -- the area for tests
  asked_by text not null references people (id),
  asked_at timestamptz not null,
  state text not null default 'asking' check (state in ('asking', 'waiting', 'running', 'passed', 'failed', 'not_run')), -- asking: Studio has not said yet that it has it
  seen_at timestamptz not null,                    -- when somebody said last that it goes on
  tested_version text,                             -- of the project in Studio
  tested_digest text,
  models jsonb,                                    -- by their roles, as the report names them: their names and their values
  tests int check (tests >= 0),                    -- how many there were, and how many of them were right
  tests_right int check (tests_right >= 0),
  why text,                                        -- why they did not run
  message text,
  ended_at timestamptz,
  primary key (area_id, id),
  check ((state in ('passed', 'failed', 'not_run')) = (ended_at is not null)),
  check ((state = 'not_run') = (why is not null))
);
create unique index asked_tests_id_idx on asked_tests (id);
create unique index asked_tests_open_idx on asked_tests (area_id, package) where state in ('asking', 'waiting', 'running');
create index asked_tests_newest_idx on asked_tests (area_id, package, asked_at desc);

grant select, insert, update, delete on asked_tests to nexgile_agents;
alter table asked_tests enable row level security;
alter table asked_tests force row level security;
create policy one_area on asked_tests
  using (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*')
  with check (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*');

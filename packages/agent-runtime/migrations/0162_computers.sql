-- 0162_computers: the computers on which agents work in a run (SBX-4, #2075): where each of them stands, and who works on it now.

create table computers (
  area_id text not null,
  run_id text not null,
  step text not null,                              -- the key of the step in the run
  case_id text not null,
  title text not null,                             -- of the step, as the package calls it
  sites jsonb not null,                            -- the sites of the package, for people
  most_ms bigint not null check (most_ms > 0),
  most_usd numeric check (most_usd >= 0),          -- null: the package says no money
  work jsonb not null,                             -- what the package says of it: who works, on which sites, what needs no question and whom to ask
  for_person text,                                 -- in whose name the run happens
  times integer not null default 0 check (times >= 0),   -- how often a box was begun for it
  rules text,                                      -- digest of the sites and rules with which the last one was opened
  acts integer not null default 0 check (acts >= 0),
  done text,                                       -- the key of the last act that stands in the record
  taken_by text,                                   -- the person who works on it in place of the agent
  taken_at timestamptz,
  hand_at timestamptz,                             -- the last act of that person
  approval_id text,                                -- a person is asked for a yes
  question_id text,                                -- a person is asked to sign in or to give a code
  question_for text check (question_for in ('sign_in', 'code')),
  active_ms bigint not null default 0 check (active_ms >= 0),
  working_since timestamptz,                       -- null: it waits, or it is over
  saved bytea,                                     -- what another box needs to go on, encrypted with the key of the case
  seen bytea,                                      -- the page as it was last, encrypted in the same way
  started_at timestamptz not null,
  ended_at timestamptz,
  primary key (area_id, run_id, step),
  foreign key (area_id, run_id) references runs (area_id, id) on delete cascade,
  check ((taken_by is null) = (taken_at is null)),
  check ((question_id is null) = (question_for is null))
);
create index computers_open_idx on computers (area_id, started_at) where ended_at is null;

grant select, insert, update, delete on computers to nexgile_agents;

alter table computers enable row level security;
alter table computers force row level security;
create policy one_area on computers
  using (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*')
  with check (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*');

-- the password with which an agent signs in on a site of a connection to the web: site:<connection>:<site>
alter table secrets drop constraint secrets_name_check;
alter table secrets add constraint secrets_name_check check (name ~ '^([a-z][a-z0-9-]{0,62}|model:[a-z0-9][a-z0-9-]{0,63}|events:[a-z][a-z0-9-]{0,62}|memory:[a-z0-9]{1,40}|site:[a-z][a-z0-9-]{0,62}:[a-z0-9.-]{1,253})$');

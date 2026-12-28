-- 0097_quality: a sample of the real work is judged after it ended (QUA-2, #2042). docs/agents/quality.md
--
-- A run that is judged has a row in `quality_runs`, and each judgement one in `quality_scores`. Both go with the run. The numbers of the days
-- stay, and nothing in them leads to a run. What people think of a run stands in `run_marks`.

-- An agent whose work is judged, as long as the settings name it.
create table quality_agents (
  area_id text not null references areas (id),
  package text not null,
  agent text not null,
  chosen_until date not null,                      -- up to this day the runs to be judged are chosen
  primary key (area_id, package, agent)
);

create table quality_runs (
  area_id text not null,
  run_id text not null,
  agent text not null,
  package text not null,
  day date not null,                               -- on which the run ended, in the time zone of the area
  version text not null,                           -- of its release
  why text not null check (why in ('sample', 'mark', 'repair')), -- only a sample says how good the agent is: the others are there because something was wrong
  place text not null,                             -- where the lot put it. In this order they are judged, so a part of them is a fair sample too
  state text not null default 'waits' check (state in ('waits', 'judged', 'none', 'left')), -- none: there is no result; left: nobody could judge it in time
  problem text,                                    -- why there is no result, or not yet
  score numeric check (score between 1 and 5),     -- the mean of its judges
  is_low boolean not null default false,           -- one of its judges says that it is not good
  tries int not null default 0,                    -- so often something broke that is no matter of a judge
  taken_by text,                                   -- the program that judges it now
  taken_until timestamptz,
  held_usd numeric not null default 0 check (held_usd >= 0), -- set aside of the money for this day, while it is judged
  next_at timestamptz,
  chosen_at timestamptz not null,
  ended_at timestamptz,
  primary key (area_id, run_id, agent),
  foreign key (area_id, run_id) references runs (area_id, id),
  check ((taken_by is null) = (taken_until is null)),
  check ((state = 'waits') = (ended_at is null)),
  check ((state = 'judged') = (score is not null))
);
create index quality_runs_waits_idx on quality_runs (area_id, package, agent, why, place) where state = 'waits';
create index quality_runs_low_idx on quality_runs (area_id, day desc, run_id desc) where is_low;

create table quality_scores (
  area_id text not null,
  run_id text not null,
  agent text not null,
  judge text not null,                             -- `judge:<file>` of the package, or `ready:<id>@<version>`
  title text not null,
  result int,                                      -- on the scale of the judge; null: there is none
  least int not null,
  most int not null,
  good_from int not null,
  problem text,                                    -- why there is no result
  model text,                                      -- that judged; null: a program did, or nobody
  reason bytea,                                    -- encrypted with the key of the case; null: its data is deleted
  cost_usd numeric not null default 0 check (cost_usd >= 0),
  at timestamptz not null,
  primary key (area_id, run_id, agent, judge),
  foreign key (area_id, run_id, agent) references quality_runs (area_id, run_id, agent) on delete cascade,
  check ((result is null) = (problem is not null))
);

-- What a sample of a day says. A release that changed on this day has a row of its own.
create table quality_days (
  area_id text not null references areas (id),
  day date not null,                               -- on which the runs ended, in the time zone of the area
  package text not null,
  agent text not null,
  version text not null,
  runs int not null default 0 check (runs >= 0),   -- in which the agent worked and that ended well
  chosen int not null default 0 check (chosen >= 0),
  judged int not null default 0 check (judged >= 0),
  low int not null default 0 check (low >= 0),
  score_sum numeric not null default 0,
  score_squares numeric not null default 0,        -- says how far they lie apart
  no_result int not null default 0 check (no_result >= 0),
  left_out int not null default 0 check (left_out >= 0),
  problem text,                                    -- why the last one of those has no result
  marks_good int not null default 0 check (marks_good >= 0), -- of people, for all runs that ended on this day and not only for the sample
  marks_bad int not null default 0 check (marks_bad >= 0),
  warned text check (warned in ('under', 'fell')), -- after this day somebody was warned
  primary key (area_id, day, package, agent, version)
);

-- The same for each judge.
create table quality_day_scores (
  area_id text not null,
  day date not null,
  package text not null,
  agent text not null,
  version text not null,
  judge text not null,
  title text not null,
  judged int not null default 0 check (judged >= 0),
  low int not null default 0 check (low >= 0),
  score_sum numeric not null default 0,
  primary key (area_id, day, package, agent, version, judge),
  foreign key (area_id, day, package, agent, version) references quality_days (area_id, day, package, agent, version) on delete cascade
);

-- What the judging has cost on a day of the calendar, whichever day the runs are from.
create table quality_costs (
  area_id text not null references areas (id),
  day date not null,
  package text not null,
  agent text not null,
  usd numeric not null default 0 check (usd >= 0),
  primary key (area_id, day, package, agent)
);

-- Thumbs up, thumbs down. One for each person and run.
create table run_marks (
  area_id text not null,
  run_id text not null,
  person_id text not null references people (id),
  is_good boolean not null,
  why bytea,                                       -- one line, encrypted with the key of the case
  at timestamptz not null,
  primary key (area_id, run_id, person_id),
  foreign key (area_id, run_id) references runs (area_id, id)
);
create index run_marks_at_idx on run_marks (area_id, at);

grant select, insert, update, delete on quality_agents, quality_runs, quality_scores, quality_days, quality_day_scores, quality_costs, run_marks to nexgile_agents;

do $$
declare
  named text;
begin
  foreach named in array array['quality_agents', 'quality_runs', 'quality_scores', 'quality_days', 'quality_day_scores', 'quality_costs', 'run_marks'] loop
    execute format('alter table %I enable row level security', named);
    execute format('alter table %I force row level security', named);
    execute format($policy$create policy one_area on %I
      using (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*')
      with check (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*')$policy$, named);
  end loop;
end
$$;

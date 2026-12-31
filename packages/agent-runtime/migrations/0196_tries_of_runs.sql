-- 0196_tries_of_runs: a run that failed is tried again as a whole (STP-5, #2173). docs/agents/tries.md
--
-- Only two new tables. Whoever has the switch `schedules` off writes nothing here, and neither does a program of the version before.

-- A run with its tries, from its start on, for a start that says how often it is tried again. No value of an input is here, and no word of a case
create table run_series (
  area_id text not null,
  id text not null,                                -- the first run
  trigger_id text not null,                        -- the start that began it
  planned_at timestamptz not null,                 -- of a schedule: the time for which it was planned. Else when it began
  -- What the start said when the first run began: how often, the pause, which failures, how a try begins. A change of it holds for the next series
  setting jsonb not null check (jsonb_typeof(setting) = 'object'),
  not_after timestamptz,                           -- no try begins later than this
  -- `runs`: the last try works, or nobody has looked at its end yet. `waits`: the next one begins at `next_at`. `asks`: a person has to go on
  state text not null default 'runs' check (state in ('runs', 'waits', 'done', 'over', 'asks', 'stopped')),
  why text check (length(why) between 1 and 60),   -- a word: why it is over, asks or was stopped
  number int not null default 1 check (number > 0),
  run_id text not null,                            -- the last try
  next_at timestamptz,
  by text,                                         -- who stopped them, or went on: a person, or `key:<id>` of an access key
  changed_at timestamptz not null,
  primary key (area_id, id),
  foreign key (area_id, id) references runs (area_id, id),
  foreign key (area_id, run_id) references runs (area_id, id),
  foreign key (area_id, trigger_id) references triggers (area_id, id),
  check ((next_at is not null) = (state = 'waits'))
);
-- What the program looks at every second
create index run_series_runs_idx on run_series (area_id, run_id) where state = 'runs';
create index run_series_waits_idx on run_series (area_id, next_at) where state = 'waits';
create index run_series_trigger_idx on run_series (area_id, trigger_id, planned_at desc, id desc);
create index run_series_ended_idx on run_series (area_id, changed_at) where state in ('over', 'asks', 'stopped');

-- Each try, the first run among them
create table run_tries (
  area_id text not null,
  series_id text not null,
  number int not null check (number > 0),
  run_id text not null,
  planned_at timestamptz not null,                 -- when it should begin
  began_at timestamptz not null,                   -- when it was written down
  -- `clock`: by itself. `now`: a person did not want to wait. `by_hand`: a person has repeated the run, and nothing goes on by itself after it
  how text not null check (how in ('clock', 'now', 'by_hand')),
  by text,                                         -- who pressed it. Null: nobody
  failed_as text check (failed_as in ('away', 'time_up', 'refused', 'unknown', 'other', 'canceled')),
  code text check (length(code) between 1 and 100),
  step text,                                       -- the step at which it failed
  system text,                                     -- the connection that this step uses
  ended_at timestamptz,
  primary key (area_id, series_id, number),
  unique (area_id, run_id),
  foreign key (area_id, series_id) references run_series (area_id, id) on delete cascade,
  foreign key (area_id, run_id) references runs (area_id, id),
  check ((by is null) = (how = 'clock'))
);

grant select, insert, update, delete on run_series, run_tries to nexgile_agents;
alter table run_series enable row level security;
alter table run_series force row level security;
create policy one_area on run_series
  using (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*')
  with check (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*');
alter table run_tries enable row level security;
alter table run_tries force row level security;
create policy one_area on run_tries
  using (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*')
  with check (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*');

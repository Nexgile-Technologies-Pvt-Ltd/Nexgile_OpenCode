-- 0203_quality_rounds: the runs that somebody chooses are judged now (EVA-4, #2189). docs/agents/quality.md#judge-the-runs-that-you-choose
--
-- A round has a name, the judges that somebody chose and the runs that were there when it began. Nothing of it stands in the tables of the daily sample,
-- so its scores bend no chart, its money is none of the sample's, and no alert speaks of it. The numbers of a round stay when a run in it is deleted.
create table quality_rounds (
  area_id text not null references areas (id),
  id uuid not null,
  name text not null check (length(name) between 1 and 200),
  made_by_kind text not null check (made_by_kind in ('person', 'access_key')),
  made_by text not null,                           -- the person, or the access key
  asked_at timestamptz not null,
  chosen jsonb not null check (jsonb_typeof(chosen) = 'object'), -- how the runs were chosen: the filter with its times as they were then, and never what was searched for
  found int not null check (found >= 0),           -- so many runs the filter found, or were named
  runs int not null check (runs >= 1),             -- so many of them are judged
  works int not null check (works >= 1),           -- the work of each agent in each of them
  left_out jsonb not null default '{}' check (jsonb_typeof(left_out) = 'object'), -- how many runs could not be judged from the beginning, by the reason
  agents jsonb not null check (jsonb_typeof(agents) = 'array'), -- whose work it is, and how much of it
  expected_usd numeric check (expected_usd >= 0),  -- what was said before. Null: nobody knew
  expected_ms bigint check (expected_ms >= 0),
  state text not null default 'working' check (state in ('working', 'done', 'stopped')),
  stopped_at timestamptz,                          -- somebody pressed Stop: what a judge looks at in this moment is still ended
  stopped_by text,
  problem text,                                    -- why nobody judges now
  next_at timestamptz,                             -- and until when
  pauses int not null default 0 check (pauses >= 0),
  short_of numeric,                                -- the limit for a day that was used up: a higher one goes on at once
  judged int not null default 0 check (judged >= 0),
  no_result int not null default 0 check (no_result >= 0),
  left_over int not null default 0 check (left_over >= 0), -- not judged when it was stopped
  low int not null default 0 check (low >= 0),
  critical int not null default 0 check (critical >= 0),
  score_sum numeric not null default 0,
  spread int[] not null default '{0,0,0,0,0}' check (array_length(spread, 1) = 5), -- how many got about 1, 2, 3, 4 and 5
  usd numeric not null default 0 check (usd >= 0),
  took_ms bigint not null default 0 check (took_ms >= 0), -- of all that is over, one after the other
  ended_at timestamptz,
  primary key (area_id, id),
  check ((state = 'working') = (ended_at is null)),
  check (state <> 'stopped' or stopped_at is not null)
);
create index quality_rounds_newest_idx on quality_rounds (area_id, asked_at desc, id desc);
create index quality_rounds_open_idx on quality_rounds (area_id, asked_at) where state = 'working';

-- Each judge of a round, and what it said of all of its work together.
create table quality_round_judges (
  area_id text not null,
  round_id uuid not null,
  judge text not null,                             -- `ready:<id>@<version>`, or `judge:<package>/<file>`
  place int not null check (place >= 0),
  asked jsonb not null check (jsonb_typeof(asked) = 'object'), -- the judge as a setting has it, and the release whose file it was
  title text not null,
  least int not null,
  most int not null,
  good_from int not null,
  judged int not null default 0 check (judged >= 0),
  low int not null default 0 check (low >= 0),
  critical int not null default 0 check (critical >= 0),
  no_result int not null default 0 check (no_result >= 0),
  not_for int not null default 0 check (not_for >= 0), -- work at which this judge does not look
  problem text,                                    -- of the last one without a result
  score_sum numeric not null default 0,
  spread int[] not null default '{0,0,0,0,0}' check (array_length(spread, 1) = 5),
  usd numeric not null default 0 check (usd >= 0),
  took_ms bigint not null default 0 check (took_ms >= 0),
  primary key (area_id, round_id, judge),
  foreign key (area_id, round_id) references quality_rounds (area_id, id) on delete cascade
);

-- What one agent did in one run, as a piece of a round. It goes with the record of the run.
create table quality_round_works (
  area_id text not null,
  round_id uuid not null,
  run_id text not null,
  agent text not null,
  package text not null,
  version text not null,
  kind text not null check (kind in ('run', 'answer')),
  place int not null check (place >= 1),           -- in this order they are judged. It is drawn by lot, so a part of them is a fair sample too
  state text not null default 'waits' check (state in ('waits', 'judged', 'none', 'left')), -- none: there is no result; left: it was stopped before
  problem text,
  score numeric check (score between 1 and 5),
  is_low boolean not null default false,
  severity text check (severity in ('low', 'medium', 'high', 'critical')),
  tries int not null default 0,
  taken_by text,
  taken_until timestamptz,
  held_usd numeric not null default 0 check (held_usd >= 0),
  next_at timestamptz,
  ended_at timestamptz,
  primary key (area_id, round_id, run_id, agent),
  foreign key (area_id, round_id) references quality_rounds (area_id, id) on delete cascade,
  foreign key (area_id, run_id) references runs (area_id, id),
  check ((taken_by is null) = (taken_until is null)),
  check ((state = 'waits') = (ended_at is null)),
  check ((state = 'judged') = (score is not null))
);
create index quality_round_works_waits_idx on quality_round_works (area_id, round_id, place) where state = 'waits';
create index quality_round_works_held_idx on quality_round_works (area_id) where held_usd > 0;
create index quality_round_works_run_idx on quality_round_works (area_id, run_id);
create index quality_round_works_low_idx on quality_round_works (area_id, package) where is_low;

create table quality_round_scores (
  area_id text not null,
  round_id uuid not null,
  run_id text not null,
  agent text not null,
  judge text not null,
  title text not null,
  result int,                                      -- on the scale of the judge; null: there is none
  least int not null,
  most int not null,
  good_from int not null,
  severity text check (severity in ('low', 'medium', 'high', 'critical')),
  problem text,
  model text,                                      -- that judged; null: a program did, or nobody
  reason bytea,                                    -- encrypted with the key of the case; null: there is none
  cost_usd numeric not null default 0 check (cost_usd >= 0),
  took_ms int not null default 0 check (took_ms >= 0),
  points_at jsonb,
  at timestamptz not null,
  primary key (area_id, round_id, run_id, agent, judge),
  foreign key (area_id, round_id, run_id, agent) references quality_round_works (area_id, round_id, run_id, agent) on delete cascade,
  check ((result is null) = (problem is not null))
);

-- What the rounds of an area have cost on a day. It has a limit of its own, `qualityRounds` in the settings.
create table quality_round_costs (
  area_id text not null references areas (id),
  day date not null,
  usd numeric not null default 0 check (usd >= 0),
  primary key (area_id, day)
);

grant select, insert, update, delete on quality_rounds, quality_round_judges, quality_round_works, quality_round_scores, quality_round_costs to nexgile_agents;
do $$
declare
  named text;
begin
  foreach named in array array['quality_rounds', 'quality_round_judges', 'quality_round_works', 'quality_round_scores', 'quality_round_costs'] loop
    execute format('alter table %I enable row level security', named);
    execute format('alter table %I force row level security', named);
    execute format($policy$create policy one_area on %I
      using (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*')
      with check (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*')$policy$, named);
  end loop;
end
$$;

-- Whoever asked for a round gets an email when it is over.
alter table notices drop constraint notices_about_check;
alter table notices add constraint notices_about_check check (about in ('approval', 'question', 'stop', 'map', 'page', 'harm', 'base', 'round'));
alter table notices drop constraint notices_kind_check;
alter table notices add constraint notices_kind_check check (kind in ('asked', 'remind', 'stand_in', 'answered', 'nobody', 'nobody_else', 'still_stopped', 'not_done', 'changed', 'no_look', 'not_right', 'over'));

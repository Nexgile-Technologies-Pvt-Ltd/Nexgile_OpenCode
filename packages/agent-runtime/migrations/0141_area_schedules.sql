-- 0141_area_schedules: an area changes its schedules without a new release (FLW-1, #2062). docs/agents/schedules.md
--
-- What an area wants stands in its settings (`schedules.<name>`). Here it stands once more beside the start, because the clock looks here. Only columns
-- that may be empty and a new table: whoever has the switch `schedules` off, and a program of the version before, sees nothing of it.
alter table triggers
  -- The value of the setting. Null: as the package says. A schedule that the area has made is in no package at all
  add column by_area jsonb check (jsonb_typeof(by_area) = 'object'),
  -- Whoever paused it: the id of a person, or `key:<id>` of an access key. `paused_at` says since when
  add column paused_by text;

-- What became of each planned time, and of each start that somebody pressed. A day that is left out has no row. No value of an input is here
create table schedule_starts (
  area_id text not null,
  id text not null,
  trigger_id text not null,
  planned_at timestamptz not null,                 -- for a start that somebody pressed, the moment when they did
  at timestamptz not null,                         -- when this was decided
  -- `joined`: the case had a run already. `left_out`: the last run was still at work. `missed`: the program was off, or a stop held it, for too long
  outcome text not null check (outcome in ('started', 'joined', 'left_out', 'missed', 'refused')),
  why text check (length(why) between 1 and 60),   -- a word, such as the reason of a refusal
  times int not null default 1 check (times > 0),  -- of `missed`: so many times in a row, and `planned_at` is the last of them
  run_id text,
  by text,                                         -- who pressed it, as in `triggers.paused_by`. Null: the clock
  primary key (area_id, id),
  foreign key (area_id, trigger_id) references triggers (area_id, id),
  foreign key (area_id, run_id) references runs (area_id, id),
  check ((run_id is not null) = (outcome in ('started', 'joined')))
);
-- However many programs come to the same time, one of them writes down what became of it
create unique index schedule_starts_once_idx on schedule_starts (area_id, trigger_id, planned_at) where by is null;
create index schedule_starts_list_idx on schedule_starts (area_id, trigger_id, planned_at desc, id desc);
create index schedule_starts_run_idx on schedule_starts (area_id, run_id) where run_id is not null;
create index schedule_starts_at_idx on schedule_starts (area_id, at);

grant select, insert, update, delete on schedule_starts to nexgile_agents;
alter table schedule_starts enable row level security;
alter table schedule_starts force row level security;
create policy one_area on schedule_starts
  using (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*')
  with check (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*');

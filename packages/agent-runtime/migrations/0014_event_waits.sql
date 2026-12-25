-- 0014_event_waits: what the interpreter of workflows needs beside the rows of runs and steps (RTM-3, #1369).

-- A step of the kind `wait` that waits for an event from outside. The row goes when the step or its run is over.
create table event_waits (
  area_id text not null,
  run_id text not null,
  step text not null,                              -- the key of the step, as in `run_steps`
  event text not null,                             -- the id of the event, as the workflow names it
  key text not null check (length(key) between 1 and 500), -- which one of them: an event has to bring the same key
  until timestamptz not null,
  created_at timestamptz not null,
  primary key (area_id, run_id, step),
  foreign key (area_id, run_id) references runs (area_id, id) on delete cascade
);
create index event_waits_event_idx on event_waits (area_id, event, key);

grant select, insert, update, delete on event_waits to nexgile_agents;

alter table event_waits enable row level security;
alter table event_waits force row level security;
create policy one_area on event_waits
  using (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*')
  with check (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*');

-- Whether a run only waits is asked at every step, also of a run with 10,000 of them. Few are open at once.
create index run_steps_open_idx on run_steps (area_id, run_id) where ended_at is null;

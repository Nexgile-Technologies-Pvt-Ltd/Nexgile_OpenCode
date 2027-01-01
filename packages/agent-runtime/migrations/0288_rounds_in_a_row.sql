-- 0288_rounds_in_a_row: two programs that answer each other, and a workflow that starts itself (#2215). Both tables are needed for some minutes, and are emptied every day.
-- What the actions of runs have worked on in other systems: with it the Runtime sees that what begins a run is the answer to a run. docs/agents/starts.md#runs-in-a-row
create table things_done (
  area_id text not null references areas (id) on delete cascade,
  thing text not null,                               -- a digest with a key of the Runtime, and never a name or a number of another system
  run_id text not null,
  is_made boolean not null,                          -- the action has made it
  rounds integer not null,                           -- of the run, as in start_rounds
  levels integer not null,
  let_go boolean not null,
  sent_at timestamptz not null,
  done_at timestamptz not null,
  primary key (area_id, thing, run_id),
  foreign key (area_id, run_id) references runs (area_id, id) on delete cascade
);
create index things_done_old_idx on things_done (area_id, done_at);
-- they go with their run
create index things_done_run_idx on things_done (area_id, run_id);

-- Of a run that began because of the work of other runs, or whose start says what it is about.
create table start_rounds (
  area_id text not null references areas (id) on delete cascade,
  run_id text not null,
  about text,                                        -- a digest, as above: what the start says that it is about
  rounds integer not null,                           -- so many runs about the same thing came before it, each soon after the work of the one before
  levels integer not null,                           -- so many runs came before it, each because of something that the one before had made
  let_go boolean not null,                           -- it was held, so what it does, somebody has looked at
  at timestamptz not null,
  primary key (area_id, run_id),
  foreign key (area_id, run_id) references runs (area_id, id) on delete cascade
);
create index start_rounds_old_idx on start_rounds (area_id, at);
create index start_rounds_about_idx on start_rounds (area_id, about, at desc) where about is not null;

grant select, insert, update, delete on things_done to nexgile_agents;
grant select, insert, delete on start_rounds to nexgile_agents;

alter table things_done enable row level security;
alter table things_done force row level security;
create policy one_area on things_done
  using (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*')
  with check (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*');
alter table start_rounds enable row level security;
alter table start_rounds force row level security;
create policy one_area on start_rounds
  using (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*')
  with check (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*');

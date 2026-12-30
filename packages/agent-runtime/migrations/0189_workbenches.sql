-- 0189_workbenches: the workbenches of agents in a run (TOL-4, #2153): where each of them stands, who works on it now, and its folder /work, piece by piece.

create table workbenches (
  area_id text not null,
  run_id text not null,
  step text not null,                              -- the key of the step in the run, or of the helper in it
  case_id text not null,
  title text not null,                             -- of the step or of the agent, as the package calls it
  image text not null check (image in ('general', 'python', 'node', 'java')),
  most_ms bigint not null check (most_ms > 0),
  most_usd numeric check (most_usd >= 0),          -- null: the package says no money
  most_commands integer not null check (most_commands > 0),
  work jsonb not null,                             -- what the package says of it: who works, what it reaches, its limits, and whom to ask
  for_person text,                                 -- in whose name the run happens
  times integer not null default 0 check (times >= 0),         -- how often a box was begun for it
  box text,                                        -- the name of the last one at the service of the boxes
  acts integer not null default 0 check (acts >= 0),
  commands integer not null default 0 check (commands >= 0),
  begun text,                                      -- the key of a command that a box was told and whose end does not stand in the record
  allowed jsonb not null default '[]',             -- packages that a person has allowed for this run
  taken_by text,                                   -- the person who works on it in place of the agent
  taken_at timestamptz,
  hand_at timestamptz,                             -- the last act of that person
  approval_id text,                                -- a person is asked for a yes
  active_ms bigint not null default 0 check (active_ms >= 0),
  working_since timestamptz,                       -- null: it waits, or it is over
  running bytea,                                   -- the commands that are at work, encrypted with the key of the case
  told bytea,                                      -- what the agent heard last, encrypted in the same way
  heard integer not null default 0 check (heard >= 0),         -- so much of what the box wanted from outside stands in the record
  refused integer not null default 0 check (refused >= 0),     -- so many addresses and packages were refused
  entries integer not null default 0 check (entries >= 0),     -- of its folder, as it was kept last
  bytes bigint not null default 0 check (bytes >= 0),
  place text not null default '/work',             -- where the next command begins
  keep_ms bigint not null check (keep_ms >= 0),    -- so long the folder stays after the step
  keep_until timestamptz,                          -- null: somebody works on it still
  folder_gone_at timestamptz,
  started_at timestamptz not null,
  ended_at timestamptz,
  primary key (area_id, run_id, step),
  foreign key (area_id, run_id) references runs (area_id, id) on delete cascade,
  check ((taken_by is null) = (taken_at is null))
);
create index workbenches_open_idx on workbenches (area_id, started_at) where ended_at is null;
create index workbenches_keep_idx on workbenches (area_id, keep_until) where keep_until is not null and folder_gone_at is null;

-- The folder of a workbench: what was new in it after each command. The bytes lie in the object store under the run, encrypted with the key of the case.
create table workbench_parts (
  area_id text not null,
  run_id text not null,
  step text not null,
  number integer not null check (number > 0),
  head text not null,                              -- the object with the names, sizes and times of the entries
  pieces jsonb not null,                           -- the objects with what the files hold, one behind the other
  bytes bigint not null check (bytes >= 0),
  is_whole boolean not null,                       -- it holds the whole folder, so nothing before it counts
  primary key (area_id, run_id, step, number),
  foreign key (area_id, run_id, step) references workbenches (area_id, run_id, step) on delete cascade
);

grant select, insert, update, delete on workbenches, workbench_parts to nexgile_agents;

alter table workbenches enable row level security;
alter table workbenches force row level security;
create policy one_area on workbenches
  using (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*')
  with check (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*');
alter table workbench_parts enable row level security;
alter table workbench_parts force row level security;
create policy one_area on workbench_parts
  using (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*')
  with check (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*');

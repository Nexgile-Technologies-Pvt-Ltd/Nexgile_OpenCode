-- 0244_schedule_calls: a schedule can call a web address by itself, without a workflow of a package (STP-6, #2174). docs/agents/schedules.md
--
-- Each call is a run like every other one, through the same gateway. Its release is one that the program makes itself from the connection and the way of the
-- call, so nobody signs it, no list has it and no start of another kind takes it. Only columns with a value for every row there is, and a new table: whoever
-- has the switch `schedules` off, and a program of the version before, sees nothing of it.
alter table releases
  -- `is_draft` is true too, so that every list of releases leaves it out. Its files stand in `statement`, and none lies in the object store
  add column is_call boolean not null default false;
alter table triggers
  -- Of a call: the release that its next run takes. Null: the active one of the package
  add column release_id text;

-- What came back from each call: the status, the time and the beginning of the answer, without the secrets in it. A call that is tried again has a row for each
create table schedule_calls (
  area_id text not null,
  id text not null,
  trigger_id text not null,
  run_id text not null,
  at timestamptz not null,                                 -- when it left, or when it was clear that it does not
  took_ms int not null check (took_ms >= 0),
  status int check (status between 100 and 599),           -- null: no answer came
  problem text check (length(problem) between 1 and 60),   -- null: the answer is the expected one. Else a word for what is wrong
  begins text check (length(begins) <= 1000),              -- null: the answer has no text, or a rule of the area shows nothing of it
  is_cut boolean not null default false,                   -- the answer goes on
  primary key (area_id, id),
  foreign key (area_id, trigger_id) references triggers (area_id, id),
  foreign key (area_id, run_id) references runs (area_id, id)
);
create index schedule_calls_run_idx on schedule_calls (area_id, run_id);
create index schedule_calls_list_idx on schedule_calls (area_id, trigger_id, at desc, id desc);
create index schedule_calls_at_idx on schedule_calls (area_id, at);

grant select, insert, update, delete on schedule_calls to nexgile_agents;
alter table schedule_calls enable row level security;
alter table schedule_calls force row level security;
create policy one_area on schedule_calls
  using (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*')
  with check (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*');

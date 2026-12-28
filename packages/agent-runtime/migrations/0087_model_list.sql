-- 0087_model_list: the models that step in for one another (MDL-2, #2030). Which ones do, and in which order, stands in the settings of the area.

-- A model that does not answer now. All copies of the program read it, so that one call tries it again after each pause, and not all of them.
create table model_states (
  area_id text not null references areas (id),
  connection text not null,
  model text not null,
  reason text not null check (reason in ('away', 'slow', 'limit')),
  since timestamptz not null,                      -- it has answered nobody of the area since then
  failures int not null check (failures > 0),      -- each one makes the pause longer
  tried_at timestamptz not null,                   -- the last call that failed
  next_try_at timestamptz not null,                -- whoever asks first after it moves it on, and tries
  message text not null,                           -- for operators: without a word of a case
  primary key (area_id, connection, model)
);

-- The last test of a model with the values that it has: a small question with a tool. Without a good one it does not step in.
create table model_tests (
  area_id text not null references areas (id),
  what text not null,                              -- a digest of the connection, the model and its values: of others, this row says nothing
  connection text not null,
  model text not null,
  problem_code text,                               -- null: it was good, or is not over yet
  problem text,
  ms int check (ms >= 0),
  version text,                                    -- as the vendor calls it
  left_out text[] not null default '{}',           -- the values that it does not take
  cost_usd numeric,                                -- null: nobody has set a price
  by_id text,                                      -- who pressed the button. Null: the program by itself
  at timestamptz,                                  -- null: the first test is not over yet
  running_until timestamptz,                       -- somebody tests it now, and has given up when this is over
  next_at timestamptz not null,                    -- when the program tests it again
  primary key (area_id, what),
  check ((problem_code is null) = (problem is null)),
  check ((ms is null) = (at is null))
);

grant select, insert, update, delete on model_states to nexgile_agents;
grant select, insert, update, delete on model_tests to nexgile_agents;

alter table model_states enable row level security;
alter table model_states force row level security;
create policy one_area on model_states
  using (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*')
  with check (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*');
alter table model_tests enable row level security;
alter table model_tests force row level security;
create policy one_area on model_tests
  using (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*')
  with check (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*');

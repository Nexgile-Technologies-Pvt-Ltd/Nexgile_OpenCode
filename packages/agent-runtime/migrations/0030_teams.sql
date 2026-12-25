-- 0030_teams: agents that ask helpers, with one budget for a case and one writer for each object (TMS-1, #1428).

-- The agent that asked, for an agent that works as its helper.
alter table run_events add column actor_called_by text;
alter table run_events add constraint run_events_called_by_check check (actor_called_by is null or actor_kind = 'agent');

-- The right to change an object in a case. Only one agent has it at a time: it takes it with its first change and keeps it until its step of
-- the workflow is over. For one call it can hand it over to a helper.
create table write_rights (
  area_id text not null,
  case_id text not null,
  object text not null,                            -- the id of its file in the business map
  run_id text not null,
  step text not null,                              -- the key of the step of the workflow. A row whose step is over counts no more
  agent_id text not null,
  given_to text,                                   -- the helper that has it now
  given_step text,                                 -- the key of the helper's own step
  since timestamptz not null,
  primary key (area_id, case_id, object, run_id, step),
  foreign key (area_id, run_id) references runs (area_id, id) on delete cascade,
  check ((given_to is null) = (given_step is null))
);
create index write_rights_run_idx on write_rights (area_id, run_id);

-- What the calls of models of several agents have taken from one budget: that of a case, or that of a step whose agent asks helpers.
create table budgets (
  area_id text not null,
  run_id text not null,
  key text not null,                               -- 'case', or the key of the step
  used_usd numeric(24, 9) not null default 0 check (used_usd >= 0),      -- with the most that the calls at work can cost
  used_tokens bigint not null default 0 check (used_tokens >= 0),
  primary key (area_id, run_id, key),
  foreign key (area_id, run_id) references runs (area_id, id) on delete cascade
);

-- The calls that are at work, each with the most that it can cost. When a call has ended, its row goes and the budget has what it did cost.
-- A row that stays belongs to a call whose process ended: nobody knows what it cost, so it counts with the most.
create table budget_calls (
  area_id text not null,
  call_id text not null,
  run_id text not null,
  key text not null,
  usd numeric(24, 9) not null check (usd >= 0),
  tokens bigint not null check (tokens >= 0),
  until timestamptz not null,                      -- a call that is at work longer than this will give nothing back
  primary key (area_id, call_id, run_id, key),
  foreign key (area_id, run_id, key) references budgets (area_id, run_id, key) on delete cascade
);
create index budget_calls_budget_idx on budget_calls (area_id, run_id, key);

grant select, insert, update, delete on write_rights, budgets to nexgile_agents;
grant select, insert, delete on budget_calls to nexgile_agents;

do $$
declare
  t text;
begin
  foreach t in array array['write_rights', 'budgets', 'budget_calls'] loop
    execute format('alter table %I enable row level security', t);
    execute format('alter table %I force row level security', t);
    execute format($policy$create policy one_area on %I
      using (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*')
      with check (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*')$policy$, t);
  end loop;
end
$$;

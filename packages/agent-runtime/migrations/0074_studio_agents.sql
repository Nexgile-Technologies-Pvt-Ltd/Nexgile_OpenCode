-- 0074_studio_agents: what each agent did, and whether it answers (LIB-1, #2076). docs/agents/connect-studio.md says what Studio hears of it.
--
-- As in `studio_days`, each event is counted once, in the transaction that deletes its note. Runs for tests are not in them.

create table studio_agent_days (
  area_id text not null references areas (id),
  day date not null,                               -- in the time zone of the area
  package text not null,
  agent text not null,
  runs int not null default 0 check (runs >= 0),   -- runs in which it worked, each once, on the day on which it ended first after that
  failed int not null default 0 check (failed >= 0), -- those of them that failed, each once
  cost_usd numeric(24, 12) not null default 0 check (cost_usd >= 0), -- of its calls of models on this day, also of the questions of `studio_agents`
  version int not null default 1,                  -- goes up with each change
  told int not null default 0,                     -- the version that Studio has
  primary key (area_id, day, package, agent)
);
create index studio_agent_days_untold_idx on studio_agent_days (day) where told < version;

-- One row for each agent that has worked, or was asked the question that its package has for it (`sign_of_life`).
create table studio_agents (
  area_id text not null references areas (id),
  package text not null,
  agent text not null,
  last_used_at timestamptz,                        -- its last call of a model in a run
  asked_at timestamptz,                            -- the last question whose end is known
  answers boolean,
  since timestamptz,                               -- since when it answers, or does not
  took_ms int check (took_ms >= 0),
  problem text check (problem ~ '^[a-z][a-z0-9_]{0,59}$'), -- why it did not answer, or why it is not asked
  next_at timestamptz,                             -- when it can be asked again; null: at once
  costs jsonb not null default '[]' check (jsonb_typeof(costs) = 'array'), -- `[milliseconds since 1970, billionths of a dollar]` of the questions of the last 24 hours
  primary key (area_id, package, agent),
  check ((asked_at is null) = (answers is null) and (asked_at is null) = (since is null) and (asked_at is null) = (took_ms is null))
);

grant select, insert, update, delete on studio_agent_days to nexgile_agents;
grant select, insert, update on studio_agents to nexgile_agents;

do $$
declare
  named text;
begin
  foreach named in array array['studio_agent_days', 'studio_agents'] loop
    execute format('alter table %I enable row level security', named);
    execute format('alter table %I force row level security', named);
    execute format($policy$create policy one_area on %I
      using (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*')
      with check (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*')$policy$, named);
  end loop;
end
$$;

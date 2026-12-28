-- 0132_model_levels: what is saved because easy requests go to a cheaper model (MDL-3, #2031). docs/agents/models.md#easy-requests-go-to-a-cheaper-model
--
-- As with the usage, a trigger counts in the transaction that writes the call into the record. So the sums are never others than those of the record,
-- nothing is missing or there twice after a program was killed, and they stay when the runs are deleted.
create table model_levels (
  area_id text not null references areas (id),
  role text not null,
  level text not null check (level in ('easy', 'normal', 'hard', 'decides')), -- `decides`: the question how hard a request is
  began timestamptz not null,                      -- a quarter of an hour, so that a month can begin at midnight in every time zone
  part smallint not null,                          -- one of eight rows that belong together, so that runs side by side do not wait for each other
  steps int not null default 0,                    -- of agents, each where it ended. None for `decides`
  calls int not null default 0,                    -- of the models of a level. None for `normal`, whose calls stand in the usage
  usd numeric not null default 0,                  -- what these calls cost
  normal_usd numeric not null default 0,           -- and what the same work costs with the model of the role, without the answers that nobody could use
  primary key (area_id, role, level, began, part)
);

grant select, insert, update, delete on model_levels to nexgile_agents;
alter table model_levels enable row level security;
alter table model_levels force row level security;
create policy one_area on model_levels
  using (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*')
  with check (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*');

create function count_level(p_event run_events, p_level text, p_steps int, p_calls int, p_usd numeric, p_normal_usd numeric) returns void language sql as $$
  insert into model_levels as l (area_id, role, level, began, part, steps, calls, usd, normal_usd)
    values (p_event.area_id, coalesce(p_event.details ->> 'role', ''), p_level, date_bin('15 minutes', p_event.at, '2000-01-01T00:00:00Z'), budget_part(p_event.run_id), p_steps, p_calls, p_usd, p_normal_usd)
    on conflict (area_id, role, level, began, part) do update
      set steps = l.steps + excluded.steps, calls = l.calls + excluded.calls, usd = l.usd + excluded.usd, normal_usd = l.normal_usd + excluded.normal_usd
$$;

create function note_level() returns trigger language plpgsql as $$
declare
  cost constant numeric := (new.details ->> 'costUsd')::numeric;
  normal constant numeric := (new.details ->> 'normalUsd')::numeric;
  lost constant numeric := coalesce((new.details ->> 'lostUsd')::numeric, 0);
begin
  if new.type = 'model.called' then
    -- without both prices nobody can say what was saved
    perform count_level(new, new.details ->> 'level', 0, 1, case when normal is null then 0 else coalesce(cost, 0) end, case when cost is null then 0 else coalesce(normal, 0) end);
  elsif new.details ->> 'by' in ('rule', 'model') then
    perform count_level(new, new.details ->> 'level', 1, 0, 0, 0);
  elsif new.details ->> 'by' = 'moved' then
    perform count_level(new, 'normal', 1, 0, 0, 0);
    perform count_level(new, 'easy', -1, 0, 0, -lost);
  else
    perform count_level(new, 'easy', 0, 0, 0, -lost);
  end if;
  return null;
end
$$;
create trigger run_events_levels after insert on run_events for each row
  when (new.type = 'model.level' or (new.type = 'model.called' and new.details ? 'level')) execute function note_level();

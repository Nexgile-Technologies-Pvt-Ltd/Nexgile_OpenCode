-- 0156_runs_of_a_cost_centre: a number of the page Cost opens the runs that it counts, also those of a cost centre (OBS-3, #1971).
-- docs/agents/usage.md
--
-- As the other facts of the filter, the cost centre of a run stands in `run_facts`, so a filter over all runs of a year reads no other table for it.
-- A run has it from its beginning and it never changes. Runs from before `run_facts` are older than the cost centres, so `count_old_run` stays as it is.

alter table run_facts add column cost_centre text;       -- null: none, as in `runs`

select set_config('agent_runtime.area_id', '*', true);
update run_facts f set cost_centre = r.cost_centre from runs r where r.area_id = f.area_id and r.id = f.run_id and r.cost_centre is not null;

create or replace function note_run_facts() returns trigger language plpgsql as $$
begin
  if tg_op = 'INSERT' then
    insert into run_facts (area_id, run_id, case_id, at, package, workflow, release_id, state, started_by_kind, started_by, error, cost_usd, working_since, cost_centre)
    values (new.area_id, new.id, new.case_id, new.created_at, new.package, new.workflow, new.release_id, new.state, new.started_by_kind, new.started_by, new.error ->> 'code',
      new.cost_usd + new.cost_rest, case when new.state = 'running' then clock_timestamp() end, new.cost_centre);
  else
    -- a run from before has no row yet: it gets one when it is counted, with everything
    update run_facts f set state = new.state, error = new.error ->> 'code', cost_usd = new.cost_usd + new.cost_rest,
      by_calls = new.door_agent is not null,
      uses = case when new.door_agent is null or f.uses @> array['agent:' || new.door_agent] then f.uses else f.uses || ('agent:' || new.door_agent) end,
      worked_ms = f.worked_ms + case when new.state <> 'running' and f.working_since is not null then ms_since(f.working_since, clock_timestamp()) else 0 end,
      working_since = case when new.state = 'running' and new.door_agent is null then coalesce(f.working_since, clock_timestamp()) end
    where f.area_id = new.area_id and f.run_id = new.id;
  end if;
  return null;
end
$$;

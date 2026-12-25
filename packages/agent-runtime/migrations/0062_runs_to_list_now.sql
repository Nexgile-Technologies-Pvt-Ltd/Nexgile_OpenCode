-- 0062_runs_to_list_now: the runs that have such events already (0061), about those of the last hour. In a file of its own, so that the programs go
-- on meanwhile. First the runs that nobody writes to at this moment, and then the few that are left: so this does not hold thousands of them
-- while it waits for one.

select set_config('agent_runtime.area_id', '*', true);
update runs set to_list = true where (area_id, id) in (select area_id, id from runs where event_count > listed_count and not to_list for no key update skip locked);
update runs set to_list = true where event_count > listed_count and not to_list;

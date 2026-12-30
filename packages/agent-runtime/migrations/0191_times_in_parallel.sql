-- 0191_times_in_parallel: what the questions over all runs of an area need to be quick (SEE-2, #2195).

-- How long a run works. It only calculates, but nobody had said so, and PostgreSQL then uses one core for every question in which it stands: over a
-- million runs that took more than a second.
alter function ms_since(timestamptz, timestamptz) parallel safe;

-- Whether a case is a conversation with an agent. It is asked only of runs that a run has started, and the cost says so: as a question inside of the
-- others, PostgreSQL would believe that it has to look into the cases for each run.
create function is_of_talk(p_area text, p_case text) returns boolean language sql stable parallel safe cost 1 as $$
  select exists (select 1 from cases where area_id = p_area and id = p_case and workflow like 'chat:%')
$$;

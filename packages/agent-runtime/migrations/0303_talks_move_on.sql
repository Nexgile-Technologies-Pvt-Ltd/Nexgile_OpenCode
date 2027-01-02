-- 0303: after the repair of an agent, its open conversations go on with the repaired release (#2215, docs/agents/stops.md#conversations)
--
-- A conversation keeps the release that it began with for a while (`releaseDays` of the settings), so that an agent does not change its ways in the middle of a talk.
-- Whoever takes a stop away for the release of today ends that for the conversations that the stop covers: their next message is answered by the release of today.
alter table conversations add column moves_on boolean not null default false;
comment on column conversations.moves_on is 'The next message is answered by the active release, however long the conversation has had its own';

-- A task of another platform has the number of the run that it began with. When a stop was taken away and another run goes on with its work, the task goes on with that one:
-- whoever asked has canceled nothing, and asks for the number that they know
alter table a2a_tasks add column works_in text;        -- the run that does its work now. Null: still the one that it began with

-- as in 0119, for the run that does the work now
create or replace function note_a2a_task() returns trigger language plpgsql as $$
begin
  with recursive up as (
    select id, parent_run_id from runs where area_id = new.area_id and id = new.run_id
    union all select r.id, r.parent_run_id from up join runs r on r.area_id = new.area_id and r.id = up.parent_run_id
  )
  update a2a_tasks t set changed_at = greatest(t.changed_at, new.at) from up
    where t.area_id = new.area_id and ((t.run_id = up.id and t.works_in is null) or t.works_in = up.id);
  return null;
end;
$$;

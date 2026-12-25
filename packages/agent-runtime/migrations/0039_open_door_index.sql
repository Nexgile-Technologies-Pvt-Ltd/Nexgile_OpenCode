-- migrate: no-transaction
-- 0039_open_door_index: the open runs of an agent of another kit, and those whose time is over (ADK-7, #1421). Without it, the look for
-- overdue runs reads every open run of the area each minute. Dropped first, because a build that fails leaves an index that does not work.
drop index concurrently if exists runs_door_idx;
create index concurrently runs_door_idx on runs (area_id, door_agent, deadline_at) where door_agent is not null and ended_at is null;

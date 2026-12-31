-- migrate: no-transaction
-- 0240_long_runs_index: finds the runs that went on over a midnight, for what the agents of a day cost (END-4, #2214). Most runs take seconds and are not in it.
drop index concurrently if exists runs_long_idx;
create index concurrently runs_long_idx on runs (area_id, ended_at, created_at) where ended_at - created_at > interval '1 hour';

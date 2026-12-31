-- migrate: no-transaction
-- 0206_wrong_runs_index: finds the work of a package that ended with an error, for a look at what went wrong (EVA-7, #2192).
drop index concurrently if exists runs_wrong_idx;
create index concurrently runs_wrong_idx on runs (area_id, package, ended_at) where state in ('failed', 'overdue');

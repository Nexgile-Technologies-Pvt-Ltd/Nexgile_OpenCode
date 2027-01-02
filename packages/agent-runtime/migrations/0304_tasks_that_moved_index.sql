-- migrate: no-transaction
-- 0304_tasks_that_moved_index: with each thing that happens in a run, a task of another platform is looked for by the run that does its work now (#2215)
drop index concurrently if exists a2a_tasks_works_in_idx;
create index concurrently a2a_tasks_works_in_idx on a2a_tasks (area_id, works_in) where works_in is not null;

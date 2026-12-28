-- migrate: no-transaction
-- SHL-4 (#1874): the automation runs that ended in the last day and those that wait for a person's decision, without going through
-- every run there was. Built concurrently, so that writes go on; dropped first, because a failed build leaves an invalid index and
-- the file runs again from the top.
drop index concurrently if exists automation_runs_finished_idx;
create index concurrently automation_runs_finished_idx on automation_runs (org_id, finished_at) where finished_at is not null;
drop index concurrently if exists automation_runs_waiting_idx;
create index concurrently automation_runs_waiting_idx on automation_runs (org_id) where status = 'waiting';

-- migrate: no-transaction
-- SOU-4 (#2254): the rules that were decided together are asked about in one agent job, so several rows of value_changes name the same one (0594).
drop index concurrently if exists value_changes_job_idx;
create index concurrently value_changes_job_idx on value_changes (agent_job_id) where agent_job_id is not null;
drop index concurrently if exists value_changes_agent_job_idx;

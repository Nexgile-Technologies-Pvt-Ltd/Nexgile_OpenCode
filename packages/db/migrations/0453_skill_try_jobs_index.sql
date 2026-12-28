-- migrate: no-transaction
-- LRN-5 (#1934): the index of the jobs that tried one proposal for a skill on old questions, newest first (their questions and
-- answers are in the report of each job), built concurrently so that writes go on during the build. It is dropped concurrently
-- first, because a failed build leaves an invalid index and the file runs again from the top.
drop index concurrently if exists agent_jobs_skill_try_idx;
create index concurrently agent_jobs_skill_try_idx
  on agent_jobs (org_id, (result ->> 'proposalId'), created_at desc) where kind = 'skill_try';

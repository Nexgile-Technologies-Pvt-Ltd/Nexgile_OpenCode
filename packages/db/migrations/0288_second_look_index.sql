-- migrate: no-transaction
-- RUL-6 (#1002): the index of the second looks at one feature document, newest first. What a second look found is the
-- report of its agent job (agent_jobs.result), so no table is needed. Built concurrently so that writes go on during the
-- build, and dropped concurrently first, because a failed build leaves an invalid index and the file runs again from the top.
drop index concurrently if exists agent_jobs_second_look_idx;
create index concurrently agent_jobs_second_look_idx
  on agent_jobs (org_id, document_id, created_at desc, id desc) where kind = 'feature_second_look';

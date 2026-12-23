-- migrate: no-transaction
-- DBR-3.2 (#1012): the index of the jobs that asked why one rule is as it is, newest first (0261 says what they are for),
-- built concurrently so that writes go on during the build. It is dropped concurrently first, because a failed build
-- leaves an invalid index and the file runs again from the top.
drop index concurrently if exists agent_jobs_rule_why_idx;
create index concurrently agent_jobs_rule_why_idx
  on agent_jobs (org_id, (result ->> 'ruleId'), created_at desc) where kind = 'explain_rule';

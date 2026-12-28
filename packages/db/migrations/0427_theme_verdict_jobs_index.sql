-- migrate: no-transaction
-- FDB-1 (#1923): the index of the jobs that looked into one feedback theme, newest first (0426 says what they are for),
-- built concurrently so that writes go on during the build. It is dropped concurrently first, because a failed build
-- leaves an invalid index and the file runs again from the top.
drop index concurrently if exists agent_jobs_theme_verdict_idx;
create index concurrently agent_jobs_theme_verdict_idx
  on agent_jobs (org_id, (result ->> 'themeId'), created_at desc) where kind = 'theme_verdict';

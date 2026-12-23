-- migrate: no-transaction
-- TRC-2: the files whose sources the job knowledge.source_changed has to look at, the ones that wait longest first. Built
-- concurrently so that writes go on during the build, and dropped concurrently first, because a failed build leaves an
-- invalid index and the file runs again from the top.
drop index concurrently if exists knowledge_files_sources_due;
create index concurrently knowledge_files_sources_due on knowledge_files (sources_due_at) where sources_due_at is not null;

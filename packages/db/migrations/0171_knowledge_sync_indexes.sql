-- migrate: no-transaction
-- SRC-5 (#903): the indexes of 0170 on tables that exist, built concurrently so that writes go on during the build. Each
-- is dropped concurrently first, because a failed build leaves an invalid index and the file runs again from the top.
-- The sources whose next run is due, across organisations; and the files of a source that wait for their conversion,
-- which the sync counts before it copies another one.
drop index concurrently if exists knowledge_sources_due;
create index concurrently knowledge_sources_due on knowledge_sources (next_sync_at) where next_sync_at is not null;
drop index concurrently if exists knowledge_files_source_converting;
create index concurrently knowledge_files_source_converting on knowledge_files (org_id, source_id) where source_id is not null and status = 'processing';

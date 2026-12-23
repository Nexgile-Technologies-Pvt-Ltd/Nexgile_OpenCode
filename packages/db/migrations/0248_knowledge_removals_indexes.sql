-- migrate: no-transaction
-- SRC-19 (#922): the indexes of 0240 on tables that exist, built concurrently so that writes go on during the build. Each
-- is dropped concurrently first, because a failed build leaves an invalid index and the file runs again from the top.
-- The files of a source that are gone there, the first that went first; and the sources that delete such files, for the
-- schedule.
drop index concurrently if exists knowledge_files_gone_idx;
create index concurrently knowledge_files_gone_idx on knowledge_files (org_id, source_id, source_gone_at) where source_state = 'withdrawn' and status <> 'deleted';
drop index concurrently if exists knowledge_sources_delete_idx;
create index concurrently knowledge_sources_delete_idx on knowledge_sources (org_id, id) where delete_after_days is not null;

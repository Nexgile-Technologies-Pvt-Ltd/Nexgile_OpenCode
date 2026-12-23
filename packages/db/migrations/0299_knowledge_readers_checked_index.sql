-- migrate: no-transaction
-- SRC-6.3 (#909): the files of a source whose permissions are to be read again, and the sources that are due.
-- Both are built concurrently so that writes go on during the build, and dropped concurrently first, because a failed build leaves
-- an invalid index and the file runs again from the top.
drop index concurrently if exists knowledge_files_checked;
create index concurrently knowledge_files_checked on knowledge_files (org_id, source_id, id) include (access_checked_at) where source_id is not null and access_state <> 'open';
drop index concurrently if exists knowledge_sources_readers_due;
create index concurrently knowledge_sources_readers_due on knowledge_sources (readers_next_at) where readers_next_at is not null;

-- migrate: no-transaction
-- SRC-1 (#890): one knowledge file per source and id of the original (0152), built concurrently on the existing table so
-- that writes go on during the build. It is dropped concurrently first, because a failed build leaves an invalid index
-- and the file runs again from the top. It also serves the foreign key to knowledge_sources and the list of a source.
drop index concurrently if exists knowledge_files_source;
create unique index concurrently knowledge_files_source
  on knowledge_files (org_id, source_id, external_id) where source_id is not null;

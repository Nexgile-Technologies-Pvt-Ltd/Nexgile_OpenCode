-- migrate: no-transaction
-- TRC-4: the files whose text waits to be read for its days, the newest first; the files and the passages with a last day, for
-- the job that tells of it; and those whose days a person set (for the foreign keys to users). Built concurrently so that
-- writes go on during the build, and dropped concurrently first, because a failed build leaves an invalid index and the
-- file runs again from the top.
drop index concurrently if exists knowledge_files_valid_read;
create index concurrently knowledge_files_valid_read on knowledge_files (valid_read, updated_at desc) where status = 'ready';
drop index concurrently if exists knowledge_files_valid_to;
create index concurrently knowledge_files_valid_to on knowledge_files (org_id, valid_to) where valid_to is not null;
drop index concurrently if exists knowledge_files_valid_set_by;
create index concurrently knowledge_files_valid_set_by on knowledge_files (valid_set_by) where valid_set_by is not null;
drop index concurrently if exists requirement_sources_valid_to;
create index concurrently requirement_sources_valid_to on requirement_sources (org_id, valid_to) where valid_to is not null;
drop index concurrently if exists requirement_sources_valid_set_by;
create index concurrently requirement_sources_valid_set_by on requirement_sources (valid_set_by) where valid_set_by is not null;

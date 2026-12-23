-- migrate: no-transaction
-- REG-2: the files another one replaces, and the files that wait to be compared, the newest first. Built concurrently so
-- that writes go on during the build, and dropped concurrently first, because a failed build leaves an invalid index and
-- the file runs again from the top.
drop index concurrently if exists knowledge_files_superseded_by;
create index concurrently knowledge_files_superseded_by on knowledge_files (org_id, superseded_by) where superseded_by is not null;
drop index concurrently if exists knowledge_files_compared;
create index concurrently knowledge_files_compared on knowledge_files (compared_version, updated_at desc) where status = 'ready';

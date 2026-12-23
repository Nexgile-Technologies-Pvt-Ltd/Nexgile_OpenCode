-- migrate: no-transaction
-- SRC-6 (#908): the files of one list of readers: to give them another one, and to find a list that no file has any more. And who
-- reads the files of a place, which every search asks for: the index alone answers it.
-- Both are built concurrently so that writes go on during the build, and dropped concurrently first, because a failed build leaves
-- an invalid index and the file runs again from the top.
drop index concurrently if exists knowledge_files_readers;
create index concurrently knowledge_files_readers on knowledge_files (org_id, readers_id) where readers_id is not null;
drop index concurrently if exists knowledge_files_access;
create index concurrently knowledge_files_access on knowledge_files (org_id, project_id, access_state) include (id, readers_id);

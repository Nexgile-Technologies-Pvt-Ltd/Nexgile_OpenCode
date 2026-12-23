-- migrate: no-transaction
-- REG-3: the files whose text waits to be read for its state, the newest first, and the files a person set a state of (for
-- the foreign key to users). Built concurrently so that writes go on during the build, and dropped concurrently first,
-- because a failed build leaves an invalid index and the file runs again from the top.
drop index concurrently if exists knowledge_files_state_read;
create index concurrently knowledge_files_state_read on knowledge_files (state_read, updated_at desc) where status = 'ready';
drop index concurrently if exists knowledge_files_state_set_by;
create index concurrently knowledge_files_state_set_by on knowledge_files (state_set_by) where state_set_by is not null;

-- migrate: no-transaction
-- TRC-5: the files that somebody keeps (0269 says what the columns are), for the list of what a person looks after and for the
-- foreign keys to users. Built concurrently so that writes go on during the build, and dropped concurrently first, because a
-- failed build leaves an invalid index and the file runs again from the top.
drop index concurrently if exists knowledge_files_owner;
create index concurrently knowledge_files_owner on knowledge_files (owner_user_id, org_id) where owner_user_id is not null;
drop index concurrently if exists knowledge_files_owner_source_user;
create index concurrently knowledge_files_owner_source_user on knowledge_files (owner_source_user_id) where owner_source_user_id is not null;
drop index concurrently if exists knowledge_files_owner_set_by;
create index concurrently knowledge_files_owner_set_by on knowledge_files (owner_set_by) where owner_set_by is not null;
drop index concurrently if exists requirement_sources_said_by;
create index concurrently requirement_sources_said_by on requirement_sources (said_by) where said_by is not null;

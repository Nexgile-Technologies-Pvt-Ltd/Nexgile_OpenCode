-- migrate: no-transaction
-- SRC-16: the files a person gave a level (for the foreign key to users). Built concurrently so that writes go on during the
-- build, and dropped concurrently first, because a failed build leaves an invalid index and the file runs again from the top.
drop index concurrently if exists knowledge_files_trust_set_by;
create index concurrently knowledge_files_trust_set_by on knowledge_files (trust_set_by) where trust_set_by is not null;

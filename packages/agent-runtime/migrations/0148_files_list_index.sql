-- migrate: no-transaction
-- 0148_files_list_index: the list of all files of an area, the newest first (FIL-7, #2028). What people look for stands in the index, so PostgreSQL reads
-- no row of the table for it: among a million files, a name that nobody has takes a third of a second, and most others a few milliseconds.
drop index concurrently if exists files_list_idx;
create index concurrently files_list_idx on files (area_id, added_at desc, id desc) include (search_name, type, given_as, size, state, personal);
drop index concurrently if exists question_files_list_idx;
create index concurrently question_files_list_idx on question_files (area_id, added_at desc, id desc);

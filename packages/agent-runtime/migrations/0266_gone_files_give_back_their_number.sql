-- migrate: no-transaction
-- 0266_gone_files_give_back_their_number: a case goes also when the program has written several files for it (#2215). When the values of a case are deleted, each of its files
-- loses its name, so the first version of one was the first version of all the others, too: the case could not be deleted, and no old record of its area. The new index is there
-- before the old one goes, so no two versions ever get the same number.
drop index concurrently if exists files_written_versions;
create unique index concurrently files_written_versions on files (area_id, case_id, name, version) where version is not null and state <> 'gone';
drop index concurrently if exists files_versions;

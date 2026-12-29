-- migrate: no-transaction
-- 0149_files_of_case_index: the files of a case, to delete some and to hold all of them, and the same file in another case (FIL-7, #2028).
drop index concurrently if exists files_case_idx;
create index concurrently files_case_idx on files (area_id, case_id) where case_id is not null;
drop index concurrently if exists files_digest_idx;
create index concurrently files_digest_idx on files (area_id, digest) where digest is not null;
-- For how long records and files stay stands in the record of the area, and every page of the list asks for it.
drop index concurrently if exists area_events_days_idx;
create index concurrently area_events_days_idx on area_events (area_id, number desc) where type in ('files.days_set', 'records.days_set');
-- The bytes of a file with an answer go after its row says that it is deleted.
drop index concurrently if exists question_files_gone_idx;
create index concurrently question_files_gone_idx on question_files (area_id, id) where state = 'gone';

-- migrate: no-transaction
-- 0167_same_file_index: in how many other cases the same file lies (FIL-7, #2028). A company sends its logo or its terms with each case. The cases that
-- have such a file stand in this index one after the other, so the list of files counts the first hundred and reads none of the others.
drop index concurrently if exists files_same_idx;
create index concurrently files_same_idx on files (area_id, digest, case_id) where digest is not null and case_id is not null and state <> 'gone';

-- migrate: no-transaction
-- 0307_files_by_their_mark: somebody has a file in their hand that was changed since, and its mark names the one that was written here (#2215).
drop index concurrently if exists files_mark_idx;
create index concurrently files_mark_idx on files (area_id, ai_mark) where ai_mark is not null;

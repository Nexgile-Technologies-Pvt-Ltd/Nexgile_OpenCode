-- migrate: no-transaction
-- 0056_subject_index: a search finds a run by what it is about, among 100,000 (CNS-3, #1529).
drop index concurrently if exists runs_subject_idx;
create index concurrently runs_subject_idx on runs (area_id, search_subject) where search_subject is not null;

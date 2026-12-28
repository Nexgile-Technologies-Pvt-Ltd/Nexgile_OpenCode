-- migrate: no-transaction
-- DFT-4 (#1912): the indexes of 0464's columns on drift_differences: the difference of an agent job (its foreign key), and that of a bug.
drop index concurrently if exists drift_differences_changes_job_idx;
create index concurrently drift_differences_changes_job_idx on drift_differences (org_id, changes_job_id) where changes_job_id is not null;
drop index concurrently if exists drift_differences_made_item_idx;
create index concurrently drift_differences_made_item_idx on drift_differences (org_id, made_item_id) where made_item_id is not null;

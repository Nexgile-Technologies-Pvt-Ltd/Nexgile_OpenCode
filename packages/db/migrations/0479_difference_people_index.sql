-- migrate: no-transaction
-- DFT-5 (#1913): the index of 0469's foreign key drift_differences.responsible_by.
drop index concurrently if exists drift_differences_responsible_by_idx;
create index concurrently drift_differences_responsible_by_idx on drift_differences (responsible_by) where responsible_by is not null;

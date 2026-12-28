-- migrate: no-transaction
-- DFT-2 (#1910): the index of the column of 0439, built concurrently so that writes go on during the build, dropped first
-- because a failed build leaves an invalid one behind and the file runs again from the top. For the difference behind a thread, and for the
-- foreign key's `set null (thread_id)` when a thread goes.
drop index concurrently if exists drift_difference_places_thread_idx;
create index concurrently drift_difference_places_thread_idx on drift_difference_places (org_id, thread_id) where thread_id is not null;

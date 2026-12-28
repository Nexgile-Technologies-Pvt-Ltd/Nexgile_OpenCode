-- migrate: no-transaction
-- MAP-5 (#1939): the index of 0490's foreign key: the differences of an oddity; and what the worker reads across organisations:
-- what stays as it is until a date (open_points_due_idx has the open ones).
drop index concurrently if exists drift_differences_open_point_idx;
create index concurrently drift_differences_open_point_idx on drift_differences (org_id, open_point_id) where open_point_id is not null;
drop index concurrently if exists open_points_kept_until_idx;
create index concurrently open_points_kept_until_idx on open_points (due_on) where state = 'decided' and verdict = 'keep' and due_on is not null;

-- migrate: no-transaction
-- 0063_runs_to_list_index: the hourly list finds its runs by `to_list` (0061), and the index that looked at `event_count` goes. An older program
-- finds them without it, only slower.
drop index concurrently if exists runs_to_list_idx;
create index concurrently runs_to_list_idx on runs (area_id, id) where to_list;
drop index concurrently if exists runs_unlisted_idx;

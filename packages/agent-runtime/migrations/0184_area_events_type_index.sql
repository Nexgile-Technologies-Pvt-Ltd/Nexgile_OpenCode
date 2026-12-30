-- migrate: no-transaction
-- 0184_area_events_type_index: how many events of a kind an area had on a day, and when the last one was (GRD-1, #2179). Without it, that reads every
-- event of the area, every few seconds. Dropped first, because a build that fails leaves an index that does not work.
drop index concurrently if exists area_events_type_idx;
create index concurrently area_events_type_idx on area_events (area_id, type, at);

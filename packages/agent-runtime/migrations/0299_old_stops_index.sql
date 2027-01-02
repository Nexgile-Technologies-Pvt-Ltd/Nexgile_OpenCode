-- migrate: no-transaction
-- 0299_old_stops_index: before each step a run asks for the stops that hold, and those that were taken away for the release of today are among them (#2215)
drop index concurrently if exists stops_old_releases_idx;
create index concurrently stops_old_releases_idx on stops (area_id) where old_releases is not null;

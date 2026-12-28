-- migrate: no-transaction
-- The settings of a connection beside its secret and its account, for the page of the connection (CNX-1, #2009): who added it, changed it or took it
-- away. Without it, that reads every event of the area. Dropped first, because a build that fails leaves an index that does not work.
drop index concurrently if exists area_events_setting_idx;
create index concurrently area_events_setting_idx on area_events (area_id, (details ->> 'name'), number desc) where type = 'setting.changed';

-- migrate: no-transaction
-- 0089_connection_events_index: who connected the account of a connection, took it back or gave it another secret, for the page of the connection
-- (CNX-3, #2011). Without it, that reads every event of the area. Dropped first, because a build that fails leaves an index that does not work.
drop index concurrently if exists area_events_connection_idx;
create index concurrently area_events_connection_idx on area_events (area_id, (details ->> 'connection'), number desc) where details ? 'connection';

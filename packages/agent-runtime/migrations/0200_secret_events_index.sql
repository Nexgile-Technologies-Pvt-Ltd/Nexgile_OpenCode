-- migrate: no-transaction
-- 0200_secret_events_index: who made a named secret, renewed it or moved another one into it, for its history (TOL-1, #2150). Without it, that reads every
-- event of the area. Dropped first, because a build that fails leaves an index that does not work.
drop index concurrently if exists area_events_secret_idx;
create index concurrently area_events_secret_idx on area_events (area_id, (details ->> 'named'), number desc) where type like 'secret.%';

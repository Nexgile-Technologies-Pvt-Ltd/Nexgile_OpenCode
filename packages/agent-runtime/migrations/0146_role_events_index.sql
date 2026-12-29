-- migrate: no-transaction
-- 0146_role_events_index: who had which role on a past day is read from the record of the area (FIN-3, #2089). Without it, that reads every event
-- of the area. Dropped first, because a build that fails leaves an index that does not work.
drop index concurrently if exists area_events_role_idx;
create index concurrently area_events_role_idx on area_events (area_id, (details ->> 'person'), number desc) where type in ('role.given', 'role.taken');

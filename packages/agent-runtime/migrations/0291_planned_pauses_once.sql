-- migrate: no-transaction
-- 0291_planned_pauses_once: of each time of a plan (0290) one stop. Several programs look for it side by side, and who takes it away before its end wants it to be over.
-- docs/agents/stops.md#a-pause-that-is-planned

drop index concurrently if exists stops_planned_idx;
create unique index concurrently stops_planned_idx on stops (area_id, planned_id, planned_from) where planned_id is not null;

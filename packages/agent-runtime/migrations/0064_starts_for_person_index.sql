-- migrate: no-transaction
-- 0064_starts_for_person_index: the runs that work in the name of a person, for somebody who sees no others (RTM-7, #1617).
drop index concurrently if exists starts_for_person_idx;
create index concurrently starts_for_person_idx on starts (area_id, for_person, run_id) where for_person is not null;

-- migrate: no-transaction
-- 0324_came_again_index: the cases for which something came that nobody has read (`0323`), and where it stands in the record.
drop index concurrently if exists cases_came_again_idx;
create index concurrently cases_came_again_idx on cases (area_id, id) where came_again > came_read;
drop index concurrently if exists run_events_came_again_idx;
create index concurrently run_events_came_again_idx on run_events (area_id, run_id, number) where type = 'case.came_again';

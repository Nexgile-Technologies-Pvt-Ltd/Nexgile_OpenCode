-- migrate: no-transaction
-- 0343_one_sender_index: the line of a trigger by its places, what is held because of its sender, and what one sender has begun (0342).
drop index concurrently if exists starts_place_idx;
create index concurrently starts_place_idx on starts (area_id, trigger_id, (coalesce(place_at, asked_at)), run_id) where begun_at is null and given_at is null and held_from is null;
drop index concurrently if exists starts_held_idx;
create index concurrently starts_held_idx on starts (area_id, trigger_id, held_from, asked_at) where held_from is not null and begun_at is null and given_at is null;
drop index concurrently if exists start_rounds_from_idx;
create index concurrently start_rounds_from_idx on start_rounds (area_id, from_whom, at desc) where from_whom is not null;

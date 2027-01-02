-- migrate: no-transaction
-- 0341_questions_of_key_index: the open questions that wait for the same, such as the password of one file, without going through every open question of the area.
drop index concurrently if exists questions_of_key_idx;
create index concurrently questions_of_key_idx on questions (area_id, request_key) where state = 'open';

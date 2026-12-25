-- migrate: no-transaction
-- 0043_tries_index: the cases of tries (STU-10, #1411). Every minute the program looks for those that nobody watches, and every hour for old ones.
drop index concurrently if exists cases_tries_idx;
create index concurrently cases_tries_idx on cases (area_id, created_at) where is_try;

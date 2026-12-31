-- migrate: no-transaction
-- 0221_words_in_turn_index: one yes or no of a person for each turn, in place of one for ever (APP-2, #2147). The new one is there before the old one goes.
drop index concurrently if exists decisions_turn_idx;
create unique index concurrently decisions_turn_idx on decisions (area_id, approval_id, person_id, turn) where answer in ('yes', 'no');
drop index concurrently if exists decisions_once_idx;

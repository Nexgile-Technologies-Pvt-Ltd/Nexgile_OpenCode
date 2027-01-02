-- migrate: no-transaction
-- 0314_makes_up_for_index: whether an action was taken back by its run is asked of each one that a run has done (`0313`).
drop index concurrently if exists action_attempts_makes_up_idx;
create index concurrently action_attempts_makes_up_idx on action_attempts (area_id, makes_up_for) where makes_up_for is not null;

-- migrate: no-transaction
-- 0322_read_as_index: each action with money asks for the ones that read like it (#2215).
drop index concurrently if exists action_attempts_read_as_idx;
create index concurrently action_attempts_read_as_idx on action_attempts (area_id, action, reads_as) where reads_as is not null;

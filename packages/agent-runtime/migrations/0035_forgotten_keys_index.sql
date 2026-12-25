-- migrate: no-transaction
-- 0036_forgotten_keys_index: which keys of the Runtime stand behind the actions of forgotten cases (RTM-8, #1446). The program looks at its
-- start: without one of them it could do such an action a second time, so it does not start.
drop index concurrently if exists action_attempts_forgotten_idx;
create index concurrently action_attempts_forgotten_idx on action_attempts (split_part(key, ':', 2)) where key like 'forgotten:%';

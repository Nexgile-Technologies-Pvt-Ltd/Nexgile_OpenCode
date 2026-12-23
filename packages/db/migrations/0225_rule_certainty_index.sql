-- migrate: no-transaction
-- RUL-2: the rules a person confirmed, for the foreign key's `set null` when an account is deleted. Built concurrently
-- so that writes go on during the build, and dropped concurrently first, because a failed build leaves an invalid index
-- and the file runs again from the top.
drop index concurrently if exists feature_rules_confirmed_by_idx;
create index concurrently feature_rules_confirmed_by_idx on feature_rules (confirmed_by) where confirmed_by is not null;

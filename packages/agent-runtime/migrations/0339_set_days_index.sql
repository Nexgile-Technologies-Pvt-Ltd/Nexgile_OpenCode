-- migrate: no-transaction
-- 0339_set_days_index: the days that letters set, and whether the day of this one stands there already (#2215, docs/agents/promises.md). By itself: nobody who
-- writes to the table waits for it.
drop index concurrently if exists promises_theirs_idx;
create index concurrently promises_theirs_idx on promises (area_id, due_on, what) where from_them;

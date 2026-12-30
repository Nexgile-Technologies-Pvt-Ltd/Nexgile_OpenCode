-- migrate: no-transaction
-- QAL (#1865): when an account is deleted, the notices this person caused are looked for three times (their names, their id); without this each reads the whole table.
drop index concurrently if exists notifications_actor_idx;
create index concurrently notifications_actor_idx on notifications (actor_id, actor_name, org_id) where actor_id is not null;

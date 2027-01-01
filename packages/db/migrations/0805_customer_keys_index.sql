-- migrate: no-transaction
-- CTL-9 (#2389): the organisations whose own key does not open their data, which each look for jobs asks for. There are hardly ever any. A build that failed
-- leaves an index that is not valid, so it goes first.
drop index concurrently if exists organizations_key_locked;
create index concurrently organizations_key_locked on organizations (id) where key_locked_at is not null;

-- migrate: no-transaction
-- END-5 (#2215): everything that happened to one thing, from an index. The one of 0662 was on left(target_id, 200), and under row-level security PostgreSQL looks a
-- condition up in an index only when its functions are leakproof: left() is not, so whoever was served by the app read all entries of the organisation for one thing. The equality
-- of texts is. What is longer than 200 characters still stands in no index (the API takes no longer one): a row that is too long for an index could not be written.
drop index concurrently if exists audit_events_one_target_idx;
create index concurrently audit_events_one_target_idx on audit_events (org_id, target_id, occurred_at desc) where length(target_id) <= 200;
drop index concurrently if exists audit_events_target_idx;

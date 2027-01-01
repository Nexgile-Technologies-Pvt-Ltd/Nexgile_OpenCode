-- migrate: no-transaction
-- SEE-6 (#2199): what was refused or failed, without reading what went well; and the events of one target, for the list and for its numbers.
-- Nothing whose length nobody holds stands in an index whole: a row that is too long for one could not be written, and an event would be lost.
drop index concurrently if exists audit_events_not_well_idx;
create index concurrently audit_events_not_well_idx on audit_events (org_id, occurred_at desc) include (outcome, action, target_type, actor_type) where outcome <> 'success';
drop index concurrently if exists audit_events_target_idx;
create index concurrently audit_events_target_idx on audit_events (org_id, left(target_id, 200), occurred_at desc) where target_id is not null;

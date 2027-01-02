-- migrate: no-transaction
-- 0301_what_people_said_yes_to: the newest requests of one rule to one role that got their yes, without a look at all others (#2215).
drop index concurrently if exists approvals_yes_idx;
create index concurrently approvals_yes_idx on approvals (area_id, rule, role, created_at desc) where state in ('given', 'used');

-- What was asked in the last weeks, for the page that says which rule asks too often.
drop index concurrently if exists approvals_time_idx;
create index concurrently approvals_time_idx on approvals (area_id, created_at desc);

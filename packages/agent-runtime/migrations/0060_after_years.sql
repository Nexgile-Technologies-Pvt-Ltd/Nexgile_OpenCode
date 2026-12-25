-- migrate: no-transaction
-- 0060_after_years: ways to a few rows among those of many years (#1570). The newest runs that did not end well, of the area and of one
-- workflow: without them, a list of those that failed reads every run of the workflow when none did. And who has just got an email: that
-- began with the person, so each email read all notices.
drop index concurrently if exists runs_not_done_idx;
create index concurrently runs_not_done_idx on runs (area_id, created_at desc, id desc) where state in ('failed', 'canceled', 'overdue');
drop index concurrently if exists runs_workflow_not_done_idx;
create index concurrently runs_workflow_not_done_idx on runs (area_id, package, workflow, created_at desc, id desc) where state in ('failed', 'canceled', 'overdue');
drop index concurrently if exists notices_ended_idx;
create index concurrently notices_ended_idx on notices (area_id, ended_at) where ended_at is not null;
drop index concurrently if exists notices_sent_idx;

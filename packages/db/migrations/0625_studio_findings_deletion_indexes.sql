-- migrate: no-transaction
-- EVA-7 (#2192): what the deletion of a project looks for by its references to 0601_studio_findings.sql, so that one with many findings goes quickly.
-- Built while people go on writing; a build that failed leaves an index that is not valid, so it goes first.
drop index concurrently if exists studio_finding_days_of_finding;
create index concurrently studio_finding_days_of_finding on studio_finding_days (org_id, project_id, finding_id);
drop index concurrently if exists studio_finding_events_of_finding;
create index concurrently studio_finding_events_of_finding on studio_finding_events (org_id, project_id, finding_id);
drop index concurrently if exists studio_watch_months_of_watch;
create index concurrently studio_watch_months_of_watch on studio_watch_months (org_id, project_id, watch_id);

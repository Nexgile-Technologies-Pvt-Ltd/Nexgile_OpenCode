-- migrate: no-transaction
-- #1697: a release names the one before it and the report of its tests. When one of these goes, PostgreSQL looks for the releases that
-- name it, and without an index it read all releases of the organisation for each. Built concurrently so that writes go on during the
-- build, and dropped concurrently first, because a failed build leaves an invalid index and the file runs again from the top.
drop index concurrently if exists studio_releases_before;
create index concurrently studio_releases_before on studio_releases (org_id, before_id) where before_id is not null;
drop index concurrently if exists studio_releases_report;
create index concurrently studio_releases_report on studio_releases (org_id, report_id) where report_id is not null;

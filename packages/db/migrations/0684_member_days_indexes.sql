-- migrate: no-transaction
-- SEE-5 (#2198): in which projects a person saved something, without a look at every version of the organisation (0683_member_days.sql).
-- Built while people save; a build that failed leaves an index that is not valid, so it goes first.
drop index concurrently if exists studio_versions_person;
create index concurrently studio_versions_person on studio_versions (org_id, created_by, created_at) include (project_id, stands_for) where created_by is not null;
-- The use that the Runtimes tell of one person, over a year.
drop index concurrently if exists studio_runtime_use_person;
create index concurrently studio_runtime_use_person on studio_runtime_use (org_id, lower(who_email), day) where who_kind = 'person' and who_email is not null;
-- The use of some people over their days; the key that the table has begins with the day. Without the quantity, so that counting on stays as cheap as it is.
drop index concurrently if exists usage_daily_person;
create index concurrently usage_daily_person on usage_daily (org_id, dimension_key, day, meter) where dimension_key >= 'userId=' and dimension_key < 'userId>';

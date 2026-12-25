-- #1505: the changes of one sitting are one line in the list of versions, and a project does not fill up
-- (apps/platform-api/src/studio/projects/sittings.ts; docs/agents/projects.md, "Sittings" and "Room for new versions").
--
-- Each finished change on the canvas is a version. Before a project has 5,000 of them, versions from the middle of old sittings are put into
-- the next one that stays. So a number counts further than a project has versions, and the service counts the versions themselves.
--
-- studio_versions.stands_for: how many versions it stands for, itself included: more than one after others were put into it.
-- studio_versions.kept_for: why it stays, where no other table says so. `comparison`: somebody compared it with another version, so there is
-- a link to it. `step`: the same, for a look at what one single version changed. `pull_request`: a merged pull request ended with it.
--
-- studio_test_reports.project_version: the version that the tests were about. A report itself names only the digest of its files.
alter table studio_versions add column stands_for integer not null default 1 check (stands_for >= 1);
alter table studio_versions add column kept_for text[] not null default '{}' check (kept_for <@ array['comparison', 'step', 'pull_request']);
alter table studio_test_reports add column project_version integer check (project_version between 1 and 1000000);

-- Reports of before: the version that the order names, or that a release was approved with, or the newest one when somebody added the file,
-- because a file was only taken when it was about that one.
update studio_test_reports r set project_version = coalesce(
  (select o.project_version from studio_runtime_orders o where o.org_id = r.org_id and o.id = r.order_id),
  (select max(e.project_version) from studio_releases e where e.org_id = r.org_id and e.project_id = r.project_id and e.report_id = r.id),
  (select max(v.version) from studio_versions v where v.org_id = r.org_id and v.project_id = r.project_id and v.created_at <= r.added_at));

do $$
declare
  one record;
begin
  for one in select * from (values
    ('studio_projects', 'version', 1), ('studio_versions', 'version', 1), ('studio_files', 'from_version', 1), ('studio_maps', 'version', 0), ('studio_map_decisions', 'version', 1),
    ('studio_git_commits', 'version', 1), ('studio_drafts', 'base_version', 1), ('studio_releases', 'project_version', 1), ('studio_runtime_orders', 'project_version', 1)) as t (name, col, least) loop
    execute format('alter table %I drop constraint %I', one.name, one.name || '_' || one.col || '_check');
    execute format('alter table %I add constraint %I check (%I between %s and 1000000) not valid', one.name, one.name || '_' || one.col || '_check', one.col, one.least);
    execute format('alter table %I validate constraint %I', one.name, one.name || '_' || one.col || '_check');
  end loop;
end $$;

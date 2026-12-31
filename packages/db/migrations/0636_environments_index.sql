-- migrate: no-transaction
-- MCH-3 (#2328): the workspaces that began with a build, for the page and for a build whose row goes. Built while people go on writing; a build of the
-- index that failed leaves one that is not valid, so it goes first.
drop index concurrently if exists workspaces_environment_build_idx;
create index concurrently workspaces_environment_build_idx on workspaces (org_id, environment_build_id) where environment_build_id is not null;

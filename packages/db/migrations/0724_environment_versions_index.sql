-- migrate: no-transaction
-- MCH-4 (#2329): who chose the version that new workspaces keep to, for the end of an account. Built while people go on writing; a build of the index that
-- failed leaves one that is not valid, so it goes first.
drop index concurrently if exists environments_pinned_by;
create index concurrently environments_pinned_by on environments (pinned_by) where pinned_by is not null;

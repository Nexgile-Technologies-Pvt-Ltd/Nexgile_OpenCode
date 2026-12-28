-- migrate: no-transaction
-- KNW-3 (#1942): the indexes of the migration before, built concurrently on the tables there are, each dropped first (a failed concurrent build leaves an
-- invalid index behind, and the file runs again from the top). No row has the new values before this release.
-- - one private area for each person and project; it also answers which areas an organisation has, and serves the foreign key `private_of`;
-- - whose area it is, and who alone has opened a file: for the accounts that are deleted.
drop index concurrently if exists spec_projects_private_key;
create unique index concurrently spec_projects_private_key on spec_projects (org_id, private_of, private_to) include (id) where kind = 'private';
drop index concurrently if exists spec_projects_private_to_idx;
create index concurrently spec_projects_private_to_idx on spec_projects (private_to) where private_to is not null;
drop index concurrently if exists knowledge_files_only_opened_by_idx;
create index concurrently knowledge_files_only_opened_by_idx on knowledge_files (only_opened_by) where only_opened_by is not null;

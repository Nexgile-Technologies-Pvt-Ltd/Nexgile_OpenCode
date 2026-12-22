-- migrate: no-transaction
-- RPO-1 (#963): the indexes of 0156's columns, built concurrently on `spec_document_links` so that writes go on during
-- the build. Each is dropped concurrently first, because a failed build leaves an invalid index and the file runs again
-- from the top.
--
-- A link is looked up by its path together with the repository it names. The path index of 0070 has the same leading
-- columns, so this one takes its place; the release before this one reads it as well.
drop index concurrently if exists spec_document_links_target_repository_idx;
create index concurrently spec_document_links_target_repository_idx
  on spec_document_links (org_id, project_id, target_path, link_repository_id) where target_path is not null;
drop index concurrently if exists spec_document_links_target_path_idx;
-- The links into one connected repository, for the foreign key's `set null (link_repository_id)` and a push's re-checks.
drop index concurrently if exists spec_document_links_repository_idx;
create index concurrently spec_document_links_repository_idx
  on spec_document_links (org_id, link_repository_id) where link_repository_id is not null;
